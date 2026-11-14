import Joi from 'joi';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import SlotChangeRequest, { SLOT_CHANGE_STATUSES } from '../models/slotChangeRequestModel.js';
import { readSeatState, seatOccupants } from '../config/advisingSeats.js';
import { idOf } from '../config/generatedTimetable.js';
import { TEACHING_DAYS, meetingsOverlap } from '../config/teachingTimetable.js';
import { serializeSelectedMeeting } from './advisingScheduleService.js';
import { toSlotChangeResponse } from './slotChangeRequestController.js';

// Staff side of slot-change requests (#43-47): Advisors and Coordinators list, search, filter and
// open advising students' requests, and compare the requested slot with the available alternatives.
// Read-only: decisions (#48) are not part of this controller.
//
// Scope (#43): an Advisor sees the requests of the advising students currently assigned to them;
// a Coordinator sees every request. "Advisor" in the list and its filter is the student's currently
// assigned Advisor, so a reassignment moves the student's requests to the new Advisor.

const objectId = Joi.string().trim().hex().length(24);
const dateOnly = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).custom((value, helpers) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : helpers.error('any.invalid');
});
const listSchema = Joi.object({
  search: Joi.string().trim().max(100).allow(''),
  status: Joi.string().trim().uppercase().valid(...SLOT_CHANGE_STATUSES).allow(''),
  advisorId: objectId.allow(''),
  courseId: objectId.allow(''),
  fromDate: dateOnly.allow(''),
  toDate: dateOnly.allow(''),
  page: Joi.number().integer().min(1).max(1_000_000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(25),
}).unknown(false);

// Submission dates are compared as calendar days in the university's timezone.
const submittedDay = { $dateToString: { date: '$submittedAt', format: '%Y-%m-%d', timezone: 'Africa/Cairo' } };
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const person = (user) => (user ? { id: user._id, fullName: user.fullName, email: user.email } : null);
const notFound = (res) => res.status(404).json({ error: 'Slot-change request not found', code: 'NOT_FOUND' });

// The students whose requests the viewer may see, or null for "all" (Coordinator).
export async function viewerStudentIds(user) {
  if (user.role === 'coordinator') return null;
  return User.distinct('_id', { assignedAdvisor: user._id });
}

// The MongoDB filter for the list, built from the viewer's scope and the validated query.
export async function requestFilter(scope, { search, status, advisorId, courseId, fromDate, toDate }) {
  const filter = {};
  const and = [];
  if (scope) and.push({ student: { $in: scope } });
  if (status) filter.status = status;
  if (courseId) filter.course = new mongoose.Types.ObjectId(courseId);
  if (advisorId) and.push({ student: { $in: await User.distinct('_id', { assignedAdvisor: advisorId }) } });
  const dates = [];
  if (fromDate) dates.push({ $gte: [submittedDay, fromDate] });
  if (toDate) dates.push({ $lte: [submittedDay, toDate] });
  if (dates.length) filter.$expr = { $and: dates };
  if (search) {
    // #44: student ID, student name or course code; the input is literal text.
    const pattern = new RegExp(escapeRegex(search), 'i');
    const students = await User.distinct('_id', { $or: [{ studentId: pattern }, { fullName: pattern }] });
    and.push({ $or: [{ student: { $in: students } }, { courseCode: pattern }] });
  }
  if (and.length) filter.$and = and;
  return filter;
}

function summarize(request, advisorsById) {
  const student = request.student;
  return {
    id: request._id,
    status: request.status,
    student: student ? { id: student._id, fullName: student.fullName, studentId: student.studentId ?? null, email: student.email } : null,
    advisor: person(student?.assignedAdvisor ? advisorsById.get(idOf(student.assignedAdvisor)) : null),
    course: { id: request.course, code: request.courseCode, name: request.courseName },
    componentType: request.componentType,
    academicTerm: request.academicTerm?._id ? { id: request.academicTerm._id, name: request.academicTerm.name } : null,
    submittedAt: request.submittedAt,
    decidedAt: request.response?.decidedAt ?? null,
  };
}

async function readAdvisors(students) {
  const ids = [...new Set(students.map((student) => student?.assignedAdvisor).filter(Boolean).map(idOf))];
  const advisors = ids.length ? await User.find({ _id: { $in: ids } }).select('fullName email').lean() : [];
  return new Map(advisors.map((advisor) => [idOf(advisor), advisor]));
}

// #43-46: GET /api/slot-change-requests?search=&status=&advisorId=&courseId=&fromDate=&toDate=&page=&limit=
// Newest first. filterOptions.courses lists the courses of every request in the viewer's scope.
export async function listSlotChangeRequests(req, res, next) {
  const { error, value } = listSchema.validate(req.query ?? {});
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_QUERY' });
  if (value.fromDate && value.toDate && value.fromDate > value.toDate) {
    return res.status(400).json({ error: 'fromDate must be on or before toDate', code: 'INVALID_QUERY' });
  }
  try {
    const scope = await viewerStudentIds(req.user);
    const scopeFilter = scope ? { student: { $in: scope } } : {};
    const filter = await requestFilter(scope, value);
    const { page, limit } = value;
    const [rows, total, scoped] = await Promise.all([
      SlotChangeRequest.find(filter).sort({ submittedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit)
        .populate('student', 'fullName studentId email assignedAdvisor').populate('academicTerm', 'name').lean(),
      SlotChangeRequest.countDocuments(filter),
      SlotChangeRequest.find(scopeFilter).select('course courseCode courseName').lean(),
    ]);
    const advisorsById = await readAdvisors(rows.map((row) => row.student));
    const courses = [...new Map(scoped.map((row) => [idOf(row.course), { id: row.course, code: row.courseCode, name: row.courseName }])).values()]
      .sort((a, b) => a.code.localeCompare(b.code));
    return res.json({ requests: rows.map((row) => summarize(row, advisorsById)), page, limit, total, filterOptions: { courses } });
  } catch (listError) {
    return next(listError);
  }
}

const dayIndex = (day) => TEACHING_DAYS.findIndex((name) => name.toLowerCase() === String(day).toLowerCase());
const byTime = (a, b) => dayIndex(a.day) - dayIndex(b.day) || a.slot - b.slot || a.slotId.localeCompare(b.slotId);

// #47: the requested meeting in the student's advising schedule, every other
// published meeting of the same offering and component with its seats, and which of the student's
// other meetings each one would clash with. Pure, so it can be checked without a database.
//   state: readSeatState(term) of the draft's term
// Returns null when the draft no longer exists.
export function compareSlots(request, draft, state) {
  if (!draft) return null;
  const courseByOffering = new Map(state.offerings.map((offering) => [idOf(offering), offering.course]));
  const describe = (meeting) => {
    const course = courseByOffering.get(idOf(meeting.courseOffering));
    return { ...serializeSelectedMeeting(meeting), courseId: course ? idOf(course) : null, courseCode: course?.code ?? null, courseName: course?.name ?? null };
  };
  const snapshotOffering = request.currentSlots?.[0]?.offeringId;
  const offering = snapshotOffering
    ? state.offerings.find((row) => idOf(row) === idOf(snapshotOffering))
    : state.offerings.find((row) => row.course && idOf(row.course) === idOf(request.course));
  const offeringId = offering ? idOf(offering) : null;
  const isRequested = (meeting) => idOf(meeting.courseOffering) === offeringId && meeting.componentType === request.componentType;

  const selected = new Set((draft.selectedMeetings ?? []).map((reference) => reference.slotId));
  const schedule = state.meetings.filter((meeting) => selected.has(meeting.slotId)).sort(byTime);
  // Legacy ambiguous requests stay readable, but cannot be approved by #48.
  const requestedId = request.currentSlots?.length === 1 ? request.currentSlots[0].slotId : null;
  const current = schedule.filter((meeting) => isRequested(meeting) && (!requestedId || meeting.slotId === requestedId));
  const currentIds = new Set(current.map((meeting) => meeting.slotId));
  const others = schedule.filter((meeting) => !currentIds.has(meeting.slotId));
  const occupants = seatOccupants(state);
  const published = offering?.publicationStatus === 'published';
  const alternatives = published
    ? state.meetings.filter((meeting) => isRequested(meeting) && meeting.publicationStatus === 'published' && !selected.has(meeting.slotId))
      .sort(byTime)
      .map((meeting) => ({
        ...describe(meeting),
        capacity: meeting.capacity,
        remainingCapacity: Math.max(0, meeting.capacity - (occupants.get(meeting.slotId)?.size ?? 0)),
        clashes: others.filter((other) => meetingsOverlap(meeting, other)).map((other) => {
          const { slotId, courseCode, courseName, componentType, day, slot, weekPattern } = describe(other);
          return { slotId, courseCode, courseName, componentType, day, slot, weekPattern };
        }),
      }))
    : [];
  return {
    draftStatus: draft.status ?? 'DRAFT',
    revision: draft.revision ?? 0,
    offeringId,
    offeringPublished: published,
    current: current.map(describe),
    schedule: schedule.map(describe),
    alternatives,
  };
}

// #46-47: GET /api/slot-change-requests/:id
// Returns { request (as the student sees it, plus draftId and academicTerm), comparison }.
// A request outside an Advisor's assigned students is reported as not found.
export async function getSlotChangeRequestForStaff(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid slot-change request ID', code: 'INVALID_ID' });
  }
  try {
    const request = await SlotChangeRequest.findById(req.params.id)
      .populate('student', 'fullName email studentId assignedAdvisor')
      .populate('academicTerm', 'name')
      .populate('response.decidedBy', 'fullName role')
      .lean();
    if (!request || !request.student) return notFound(res);
    if (req.user.role !== 'coordinator' && idOf(request.student.assignedAdvisor) !== idOf(req.user._id)) return notFound(res);

    const advisor = request.student.assignedAdvisor
      ? await User.findById(request.student.assignedAdvisor).select('fullName email').lean() : null;
    const draft = await DraftSchedule.findById(request.advisingSchedule).lean();
    const comparison = draft ? compareSlots(request, draft, await readSeatState(draft.academicTerm)) : null;
    return res.json({
      request: {
        ...toSlotChangeResponse(request, request.student, advisor),
        draftId: request.advisingSchedule,
        academicTerm: request.academicTerm?._id ? { id: request.academicTerm._id, name: request.academicTerm.name } : null,
      },
      comparison,
    });
  } catch (detailError) {
    return next(detailError);
  }
}

import Joi from 'joi';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import SlotChangeRequest, { COMPONENT_TYPES, NOTE_MAX_LENGTH } from '../models/slotChangeRequestModel.js';
import { advisingScheduleReader, PROCESSED, READY_FOR_STUDENT_REVIEW } from '../config/slotChangeSchedule.js';
import { notifyAdvisorOfSlotChange } from '../config/notifications.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { lockStudentForAcademicRecords } from './academicRecordWriteService.js';

const LOCKED_REASONS = {
  NO_ACTIVE_TERM: 'There is no active academic term.',
  ADVISING_DEADLINE_PASSED: 'The advising deadline has passed.',
  NOT_IN_REVIEW: 'You can ask for a change only while your schedule is ready for your review.',
  SCHEDULE_PROCESSED: 'Your schedule is processed. Slot changes can no longer be requested.',
};
const COMPONENT_LABELS = { LECTURE: 'lecture', TUTORIAL: 'tutorial', LAB: 'lab' };

const createSchema = Joi.object({
  courseId: Joi.string().hex().length(24).required()
    .messages({ 'string.hex': 'courseId must be a valid id', 'string.length': 'courseId must be a valid id' }),
  componentType: Joi.string().trim().uppercase().valid(...COMPONENT_TYPES).required()
    .messages({ 'any.only': 'componentType must be LECTURE, TUTORIAL or LAB' }),
  currentSlotId: Joi.string().min(1).max(240),
  note: Joi.string().trim().allow('').max(NOTE_MAX_LENGTH).default(''),
}).unknown(false);

function refusal(status, code, message, details) {
  return Object.assign(new Error(message), { status, code, details });
}

function handleError(error, res, next) {
  if (error.status) return res.status(error.status).json({ error: error.message, code: error.code, ...(error.details ?? {}) });
  if (error.code === 11000) {
    return res.status(409).json({ error: 'You already have a pending request for this course component.', code: 'REQUEST_ALREADY_PENDING' });
  }
  if (['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) return res.status(400).json({ error: error.message });
  return next(error);
}

// The active term, the student's schedule in it, and why a request is not allowed now (or null).
// The deadline is checked first: after it, nothing can be requested whatever the schedule state.
async function readRequestWindow(studentId, now, session = null) {
  const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).session(session).lean();
  if (!term) return { term: null, schedule: null, lockedCode: 'NO_ACTIVE_TERM' };
  const schedule = await advisingScheduleReader.read(studentId, term._id, session);
  let lockedCode = null;
  // "Before the advising deadline": closed from the deadline moment on, as in #39 and #57.
  if (now >= new Date(term.advisingEnd)) lockedCode = 'ADVISING_DEADLINE_PASSED';
  // #81: no new pre-processing request once the schedule is final.
  else if (schedule?.status === PROCESSED) lockedCode = 'SCHEDULE_PROCESSED';
  else if (schedule?.status !== READY_FOR_STUDENT_REVIEW) lockedCode = 'NOT_IN_REVIEW';
  return { term, schedule, lockedCode };
}

const person = (user) => (user ? { id: user._id, fullName: user.fullName, email: user.email } : null);

// #41: the Advisor or Coordinator answer, with who decided and any approved replacement slot.
function toDecisionResponse(response) {
  if (!response) return null;
  const decidedBy = response.decidedBy;
  return {
    note: response.note ?? '',
    decidedAt: response.decidedAt,
    decidedBy: decidedBy?.fullName ? { fullName: decidedBy.fullName, role: decidedBy.role } : null,
    replacementGroup: response.replacementGroup ?? null,
    ...(response.replacementSlots ? { replacementSlots: response.replacementSlots } : {}),
  };
}

export function toSlotChangeResponse(request, student, advisor) {
  return {
    _id: request._id,
    status: request.status,
    student: { ...person(student), studentId: student?.studentId ?? null },
    advisor: person(advisor),
    course: { id: request.course, code: request.courseCode, name: request.courseName },
    componentType: request.componentType,
    currentGroup: request.currentGroup,
    ...(request.currentSlots ? { currentSlots: request.currentSlots } : {}),
    note: request.note,
    submittedAt: request.submittedAt,
    withdrawnAt: request.withdrawnAt ?? null,
    response: toDecisionResponse(request.response),
  };
}

// The request with its advisor and deciding staff member filled in, as the student sees it.
async function readStudentView(filter, student, sort = null) {
  let found = SlotChangeRequest.find(filter);
  if (sort) found = found.sort(sort);
  const requests = await found.populate('advisor', 'fullName email').populate('response.decidedBy', 'fullName role').lean();
  return requests.map((request) => toSlotChangeResponse(request, student, request.advisor));
}

// #40 - What the student may ask to change now: the courses of their review-ready schedule with
// each component's current slot. Incomplete drafts stay hidden (#31), so courses is empty unless
// the schedule is Ready for Student Review.
export async function getMySlotChangeOptions(req, res, next) {
  const now = new Date();
  try {
    const { term, schedule, lockedCode } = await readRequestWindow(req.user._id, now);
    const inReview = schedule?.status === READY_FOR_STUDENT_REVIEW;
    return res.json({
      canRequest: !lockedCode,
      lockedCode,
      lockedReason: lockedCode ? LOCKED_REASONS[lockedCode] : null,
      advisingDeadline: term?.advisingEnd ?? null,
      courses: inReview
        ? schedule.courses.map((course) => ({
          courseId: course.courseId,
          code: course.code,
          name: course.name,
          components: COMPONENT_TYPES.filter((type) => type in (course.components ?? {}))
            .map((type) => ({ type,
              group: course.components[type]?.groupId ? course.components[type] : null,
              slots: course.components[type]?.slots ?? null })),
        }))
        : [],
    });
  } catch (error) {
    return handleError(error, res, next);
  }
}

// #40 - Submit a slot-change request for one assigned lecture, tutorial or lab slot, with an
// optional note. The student never picks the new slot; staff do (#48).
export async function createSlotChangeRequest(req, res, next) {
  const now = new Date();
  const { error, value } = createSchema.validate(req.body ?? {});
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });

  let created;
  let student;
  try {
    const initialTerm = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).select('_id').lean();
    if (!initialTerm) throw refusal(409, 'NO_ACTIVE_TERM', LOCKED_REASONS.NO_ACTIVE_TERM);
    await withOfferingTermTransaction(initialTerm._id, async (session) => {
      await lockStudentForAcademicRecords(req.user._id, session);
      student = await User.findById(req.user._id).session(session);
      if (!student.isActive || student.role !== 'advising_student') {
        throw refusal(409, 'INVALID_ADVISING_STUDENT', 'An active advising student is required.');
      }
      const { term, schedule, lockedCode } = await readRequestWindow(student._id, now, session);
      if (lockedCode) throw refusal(409, lockedCode, LOCKED_REASONS[lockedCode]);
      if (String(term._id) !== String(initialTerm._id)) throw refusal(409, 'TERM_CHANGED', 'The active term changed; reload before submitting.');

      const course = schedule.courses.find((entry) => String(entry.courseId) === value.courseId.toLowerCase());
      const group = course?.components?.[value.componentType];
      if (!group?.slots?.length) {
        throw refusal(400, 'NO_CURRENT_SLOT', 'Pick a course component that is in your schedule.',
          { fieldErrors: { componentType: 'Pick a component that is in your schedule.' } });
      }
      if (!value.currentSlotId && group.slots.length !== 1) {
        throw refusal(400, 'CURRENT_SLOT_REQUIRED', 'Choose the exact meeting you want to change.');
      }
      const current = value.currentSlotId ? group.slots.find((slot) => slot.slotId === value.currentSlotId) : group.slots[0];
      if (!current) throw refusal(400, 'NO_CURRENT_SLOT', 'Choose a meeting currently assigned for this course component.');

      const pending = await SlotChangeRequest.exists({
        student: student._id, academicTerm: term._id, course: value.courseId, componentType: value.componentType, status: 'PENDING',
      }).session(session);
      if (pending) {
        throw refusal(409, 'REQUEST_ALREADY_PENDING',
          `You already have a pending request for the ${course.code} ${COMPONENT_LABELS[value.componentType]}.`);
      }

      [created] = await SlotChangeRequest.create([{
        student: student._id,
        advisor: student.assignedAdvisor ?? null,
        academicTerm: term._id,
        advisingSchedule: schedule.id,
        course: value.courseId,
        courseCode: course.code,
        courseName: course.name,
        componentType: value.componentType,
        currentSlots: [current],
        note: value.note,
        submittedAt: now,
      }], { session });

      // Menna's #52 "pending-request type" filter reads this field. NONE is dropped when a real
      // pending request exists. #42 and #48 remove SLOT_CHANGE when no Pending request is left.
      await User.collection.updateOne({ _id: student._id, role: 'advising_student' }, [{
        $set: {
          pendingRequestTypes: {
            $setUnion: [
              { $filter: { input: { $ifNull: ['$pendingRequestTypes', []] }, cond: { $ne: ['$$this', 'NONE'] } } },
              ['SLOT_CHANGE'],
            ],
          },
        },
      }], { session });
    }, { lockCurriculum: true });
  } catch (createError) {
    return handleError(createError, res, next);
  }

  // #119 - after the request is saved, so a failed notification never undoes it.
  await notifyAdvisorOfSlotChange('SUBMITTED', student, created);
  const advisor = created.advisor ? await User.findById(created.advisor).select('fullName email').lean() : null;
  return res.status(201).json({ request: toSlotChangeResponse(created, student, advisor) });
}

// #41 - The student's slot-change requests in the active term, newest first, with their status and
// the Advisor or Coordinator response. No active term means no requests to show.
export async function listMySlotChangeRequests(req, res, next) {
  try {
    const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).select('_id').lean();
    if (!term) return res.json({ requests: [] });
    const requests = await readStudentView({ student: req.user._id, academicTerm: term._id }, req.user, { submittedAt: -1 });
    return res.json({ requests });
  } catch (error) {
    return handleError(error, res, next);
  }
}

// Shared by withdrawal and staff decisions; the caller's transaction includes the request write.
export async function clearSlotChangePendingType(studentId, session) {
  const stillPending = await SlotChangeRequest.exists({ student: studentId, status: 'PENDING' }).session(session);
  if (stillPending) return;
  await User.collection.updateOne({ _id: studentId, role: 'advising_student' }, [{
    $set: {
      pendingRequestTypes: {
        $let: {
          vars: { rest: { $filter: { input: { $ifNull: ['$pendingRequestTypes', []] }, cond: { $ne: ['$$this', 'SLOT_CHANGE'] } } } },
          in: { $cond: [{ $eq: [{ $size: '$$rest' }, 0] }, ['NONE'], '$$rest'] },
        },
      },
    },
  }], { session });
}

// #42 - Withdraw one of my Pending requests. Allowed at any time while it is Pending (no deadline).
// The status change is conditional on PENDING, so a withdrawal and a staff decision (#48) cannot
// both succeed.
export async function withdrawSlotChangeRequest(req, res, next) {
  const now = new Date();
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid slot-change request ID', code: 'INVALID_ID' });
  }
  const studentId = req.user._id;

  const session = await mongoose.startSession();
  let withdrawn;
  try {
    await session.withTransaction(async () => {
      // Serialize flag cleanup with submissions and decisions for other requests of this student.
      await lockStudentForAcademicRecords(studentId, session);
      // Another student's request is reported as not found.
      const own = await SlotChangeRequest.exists({ _id: req.params.id, student: studentId }).session(session);
      if (!own) throw refusal(404, 'NOT_FOUND', 'Slot-change request not found');

      withdrawn = await SlotChangeRequest.findOneAndUpdate(
        { _id: req.params.id, student: studentId, status: 'PENDING' },
        { $set: { status: 'WITHDRAWN', withdrawnAt: now } },
        { new: true, session },
      );
      if (!withdrawn) throw refusal(409, 'NOT_PENDING', 'Only a pending request can be withdrawn.');

      // Menna's #52 filter: drop SLOT_CHANGE when no Pending slot-change request is left, and
      // write NONE when nothing else is pending, so "No pending requests" finds the student.
      await clearSlotChangePendingType(studentId, session);
    });
  } catch (withdrawError) {
    return handleError(withdrawError, res, next);
  } finally {
    await session.endSession();
  }

  // #119 - after the withdrawal is saved, so a failed notification never undoes it.
  await notifyAdvisorOfSlotChange('WITHDRAWN', req.user, withdrawn);
  const [request] = await readStudentView({ _id: withdrawn._id }, req.user);
  return res.json({ request });
}

// #43 - Staff list of advising-student slot-change requests in the active term, oldest first so the
// longest-waiting request is on top. All statuses are included (#45 filters by status).
// An Advisor sees requests of the students currently assigned to them; a Coordinator sees all.
// The advisor shown is the student's current advisor, so a reassigned student's requests move
// to the new advisor.
export async function listSlotChangeRequests(req, res, next) {
  try {
    const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).select('_id').lean();
    if (!term) return res.json({ requests: [] });

    const filter = { academicTerm: term._id };
    if (req.user.role === 'advisor') {
      const assigned = await User.find({ role: 'advising_student', assignedAdvisor: req.user._id }).select('_id').lean();
      if (!assigned.length) return res.json({ requests: [] });
      filter.student = { $in: assigned.map((student) => student._id) };
    }

    const requests = await SlotChangeRequest.find(filter)
      .sort({ submittedAt: 1, _id: 1 })
      .populate({ path: 'student', select: 'fullName email studentId assignedAdvisor',
        populate: { path: 'assignedAdvisor', select: 'fullName email' } })
      .populate('response.decidedBy', 'fullName role')
      .lean();
    return res.json({
      requests: requests.map((request) => toSlotChangeResponse(request, request.student, request.student?.assignedAdvisor)),
    });
  } catch (error) {
    return handleError(error, res, next);
  }
}

import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import LectureTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialTemplate from '../models/tutorialScheduleTemplateModel.js';
import { readAssignedSchedule, readTemplateSessions, studentScheduleResponse,
  eligibleSchedulePairs, canExportSchedule, readError, readPublishedOfferingSessions, scheduleSlots } from './generatedScheduleReadService.js';
import { createSchedulePdf } from '../config/schedulePdf.js';
import AcademicTerm from '../models/termModel.js';
import { advisingScheduleReader, PROCESSED, READY_FOR_STUDENT_REVIEW } from '../config/slotChangeSchedule.js';

const handle = (error, res, next) => error.status ? res.status(error.status).json({ error: error.message }) : next(error);

export async function advisingStudentView(student, viewer, academicTermId) {
  const self = String(student._id) === String(viewer._id);
  if (!self && !['coordinator', 'administrator'].includes(viewer.role) && !(viewer.role === 'advisor'
    && String(student.assignedAdvisor) === String(viewer._id))) readError(403, 'Only the assigned Advisor or a Coordinator can view this advising schedule');
  if (academicTermId != null && !mongoose.isObjectIdOrHexString(academicTermId)) readError(400, 'Invalid academic term ID');
  const term = academicTermId ? await AcademicTerm.findById(academicTermId).lean()
    : await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).lean();
  if (!term) readError(404, 'No active academic term found');
  const schedule = await advisingScheduleReader.read(student._id, term._id, null, { includeDraft: !self });
  // Ready (#80) or final (#81). A reopened schedule is a Draft again and stays hidden (#82).
  if (!schedule || (self && ![READY_FOR_STUDENT_REVIEW, PROCESSED].includes(schedule.status))) readError(404, 'No schedule is ready for student review');
  const processed = schedule.status === PROCESSED;
  const courses = schedule.courses.map((course) => ({ ...course,
    details: Object.fromEntries(Object.entries(course.components).map(([type, component]) => [type,
      component.slots.map((meeting) => ({ meetings: [{ ...meeting, type }] }))])) }));
  return { student: { id: student._id, fullName: student.fullName, studentId: student.studentId,
    major: student.major, semester: schedule.semesterNumber }, term: { id: term._id, name: term.name },
  status: schedule.status, revision: schedule.revision, processed, exportable: processed,
  updatedAt: schedule.updatedAt ?? null, slots: scheduleSlots, courses,
  timetable: courses.map((course) => ({ courseId: course.courseId, courseCode: course.code, courseName: course.name,
    creditHours: course.creditHours, courseType: course.type, slots: Object.values(course.details).flat() })) };
}

export async function getMyRegisteredCourses(req, res, next) {
  try {
    if (req.user.role === 'advising_student') {
      const view = await advisingStudentView(req.user, req.user, req.query?.academicTermId);
      return res.json({ totalCreditHours: view.courses.reduce((total, course) => total + course.creditHours, 0),
        courses: view.courses, term: view.term.name, academicTerm: view.term, status: view.status, processed: view.processed, updatedAt: view.updatedAt });
    }
    const { term, courses } = await readAssignedSchedule(req.user._id);
    return res.json({ totalCreditHours: courses.reduce((total, course) => total + course.creditHours, 0), courses, term: term.name });
  } catch (error) { return handle(error, res, next); }
}

export async function getMyCourseTimetable(req, res, next) {
  const { courseId } = req.params;
  if (!mongoose.isObjectIdOrHexString(courseId)) return res.status(400).json({ error: 'Invalid course ID' });
  try {
    const advising = req.user.role === 'advising_student';
    const { term, courses } = advising
      ? await advisingStudentView(req.user, req.user, req.query?.academicTermId)
      : await readAssignedSchedule(req.user._id);
    const course = courses.find((entry) => String(entry.courseId) === courseId.toLowerCase());
    if (!course) readError(404, 'This course is not on your schedule for the term');

    const assigned = Object.values(course.details).flatMap((groups) => groups.flatMap((group) => group.meetings));
    const assignedIds = new Set(assigned.map((meeting) => meeting.slotId));
    const offeringId = advising ? course.offeringId : assigned[0]?.courseOfferingId;
    const published = await readPublishedOfferingSessions(term._id ?? term.id, offeringId);
    const meetings = new Map(published.map((meeting) => [meeting.slotId, meeting]));
    // Keep visible assignments even if their published timetable is no longer available.
    for (const meeting of assigned) if (!meetings.has(meeting.slotId)) meetings.set(meeting.slotId, meeting);

    const sessions = [...meetings.values()].map((meeting) => ({
      id: meeting.slotId,
      isAssigned: assignedIds.has(meeting.slotId),
      type: meeting.type,
      day: meeting.day,
      slot: meeting.slot,
      weekPattern: meeting.weekPattern,
      roomLocation: meeting.roomLocation ?? meeting.room?.roomLocation ?? null,
      instructors: (meeting.instructors ?? [meeting.instructor]).map((instructor) => instructor?.name).filter(Boolean),
      majorName: meeting.majorName ?? null,
      semesterNumber: meeting.semesterNumber ?? null,
      groupNumber: meeting.groupNumber,
      tutorialNumber: meeting.tutorialNumber,
      labNumber: meeting.labNumber,
    }));
    return res.json({ slots: scheduleSlots, sessions });
  } catch (error) { return handle(error, res, next); }
}

export async function getSwapEligibleGroups(req, res, next) {
  try {
    const own = await readAssignedSchedule(req.user._id);
    const cohort = { academicTerm: own.term._id, major: own.assignment.major, semesterNumber: own.assignment.semesterNumber };
    const [lectures, tutorials, electives, declaration] = await Promise.all([
      LectureTemplate.find({ ...cohort, publicationStatus: 'published' }).lean(),
      TutorialTemplate.find({ ...cohort, publicationStatus: 'published' }).lean(),
      ElectiveSchedule.find({ ...cohort, publicationStatus: 'published' }).lean(),
      ElectiveDeclaration.findOne({ student: req.user._id, academicTerm: own.term._id }).lean(),
    ]);
    const sessions = await readTemplateSessions([...lectures, ...tutorials, ...electives], { selections: declaration?.selections ?? [] });
    return res.json({ currentAssignment: { groupNumber: own.assignment.groupNumber, tutorialNumber: own.assignment.tutorialNumber },
      eligibleGroups: eligibleSchedulePairs(own.assignment, own.sessions, lectures, tutorials, sessions, electives) });
  } catch (error) { return handle(error, res, next); }
}

export async function getStudentSchedule(req, res, next) {
  const targetId = req.params.studentId;
  if (!mongoose.isObjectIdOrHexString(targetId)) return res.status(400).json({ error: 'Invalid student ID; use User._id' });
  const viewerRole = req.user.role;
  if (['normal_student', 'advising_student'].includes(viewerRole)) {
    if (String(req.user._id) !== String(targetId)) return res.status(403).json({ error: 'You can only view your own schedule' });
  } else if (!['administrator', 'coordinator', 'advisor'].includes(viewerRole)) {
    return res.status(403).json({ error: 'Access denied: unauthorized role' });
  }
  try {
    const student = await User.findById(targetId).lean();
    if (!student) readError(404, 'Student not found');
    if (!['normal_student', 'advising_student'].includes(student.role)) readError(403, 'This account is not a student');
    if (student.role === 'advising_student') return res.json(await advisingStudentView(student, req.user, req.query?.academicTermId));
    return res.json(studentScheduleResponse(student, await readAssignedSchedule(student._id)));
  } catch (error) { return handle(error, res, next); }
}

export async function downloadMySchedule(req, res, next) {
  try {
    // #81: an advising student downloads only their processed schedule, never a Ready or Draft one.
    if (req.user.role === 'advising_student') {
      const view = await advisingStudentView(req.user, req.user, req.query?.academicTermId);
      if (!view.processed) readError(403, 'Advising schedule download is available only after processing');
      return sendSchedulePdf(res, req.user, advisingPdfSchedule(view));
    }
    // Generated assignments have no advising processing state. Never infer it
    // from a legacy schedule or a profile label.
    if (req.user.role !== 'normal_student') readError(403, 'Advising schedule download is available only after processing');
    const schedule = await readAssignedSchedule(req.user._id);
    if (!canExportSchedule(req.user, schedule.assignment)) readError(403, 'This schedule is not available for export');
    return sendSchedulePdf(res, req.user, schedule);
  } catch (error) { return handle(error, res, next); }
}

async function sendSchedulePdf(res, student, schedule) {
  const pdf = await createSchedulePdf(student, schedule);
  const name = `schedule-${student.studentId}-${schedule.term.name}`.replace(/[^a-zA-Z0-9_-]/g, '-');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.send(pdf);
}

// The processed advising schedule in the PDF's session shape. Advising meetings can mix
// groups, so there is no single group/tutorial assignment for the header.
export function advisingPdfSchedule(view) {
  const sessions = view.courses.flatMap((course) => Object.entries(course.components).flatMap(([type, component]) =>
    component.slots.map((meeting) => ({ day: meeting.day, slot: meeting.slot, weekPattern: meeting.weekPattern,
      courseCode: course.code, courseName: course.name, type,
      room: { roomLocation: meeting.roomLocation ?? null },
      groupNumber: meeting.groupNumber, tutorialNumber: meeting.tutorialNumber,
      instructors: meeting.instructor ? [meeting.instructor] : [] }))));
  return { term: view.term, assignment: null, sessions };
}

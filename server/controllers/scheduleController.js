import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import LectureTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialTemplate from '../models/tutorialScheduleTemplateModel.js';
import { readAssignedSchedule, readTemplateSessions, studentScheduleResponse,
  eligibleSchedulePairs, canExportSchedule, readError } from './generatedScheduleReadService.js';
import { createSchedulePdf } from '../config/schedulePdf.js';

const handle = (error, res, next) => error.status ? res.status(error.status).json({ error: error.message }) : next(error);

export async function getMyRegisteredCourses(req, res, next) {
  try {
    const { term, courses } = await readAssignedSchedule(req.user._id);
    return res.json({ totalCreditHours: courses.reduce((total, course) => total + course.creditHours, 0), courses, term: term.name });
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
    return res.json(studentScheduleResponse(student, await readAssignedSchedule(student._id)));
  } catch (error) { return handle(error, res, next); }
}

export async function downloadMySchedule(req, res, next) {
  try {
    // Generated assignments have no advising processing state. Never infer it
    // from a legacy schedule or a profile label.
    if (req.user.role !== 'normal_student') readError(403, 'Advising schedule download is available only after processing');
    const schedule = await readAssignedSchedule(req.user._id);
    if (!canExportSchedule(req.user, schedule.assignment)) readError(403, 'This schedule is not available for export');
    const pdf = await createSchedulePdf(req.user, schedule);
    const name = `schedule-${req.user.studentId}-${schedule.term.name}`.replace(/[^a-zA-Z0-9_-]/g, '-');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.pdf"`);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(pdf);
  } catch (error) { return handle(error, res, next); }
}

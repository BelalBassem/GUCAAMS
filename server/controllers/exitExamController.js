import Joi from 'joi';
import mongoose from 'mongoose';
import ExitExamRequest, { EXIT_EXAM_REASON_TYPES, EXIT_EXAM_STATUSES } from '../models/exitExamRequestModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import { remainingFailedCourses, exitExamBlocker } from '../config/exitExamEligibility.js';
import { notifyExitExamDecision, notifyCoordinators } from '../config/notifications.js';

const objectId = (name) => Joi.string().trim().hex().length(24)
  .messages({ 'string.hex': `${name} must be a valid id`, 'string.length': `${name} must be a valid id` });

const createSchema = Joi.object({
  studentId: objectId('studentId').required(),
  courseId: objectId('courseId').required(),
  reasonType: Joi.string().valid(...EXIT_EXAM_REASON_TYPES).required(),
  explanation: Joi.string().trim().max(1000).required(),
});
const decisionSchema = Joi.object({
  decision: Joi.string().valid('APPROVED', 'REJECTED').required(),
  responseNote: Joi.string().trim().max(1000).required(),
});
// An empty value means the filter is cleared
const listQuerySchema = Joi.object({
  status: Joi.string().trim().allow('').valid(...EXIT_EXAM_STATUSES),
  studentId: objectId('studentId').allow(''),
}).unknown(true);

const POPULATE = [
  { path: 'student', select: 'fullName email studentId' },
  { path: 'course', select: 'code name' },
  { path: 'requestedBy', select: 'fullName email' },
  { path: 'decidedBy', select: 'fullName email' },
];

const idOf = (value) => String(value?._id ?? value);
const httpError = (status, message) => Object.assign(new Error(message), { status });

function serializePerson(user) {
  return user ? { id: user._id, fullName: user.fullName, email: user.email } : null;
}

function serializeRequest(request) {
  const { student, course } = request;
  return {
    id: request._id,
    student: student ? { id: student._id, fullName: student.fullName, email: student.email, studentId: student.studentId } : null,
    course: course ? { id: course._id, code: course.code, name: course.name } : null,
    requestedBy: serializePerson(request.requestedBy),
    reasonType: request.reasonType,
    explanation: request.explanation,
    status: request.status,
    responseNote: request.responseNote ?? null,
    decidedBy: serializePerson(request.decidedBy),
    decidedAt: request.decidedAt ?? null,
    createdAt: request.createdAt,
  };
}

// Only the student's currently assigned advisor works on their exit-exam requests
async function findAssignedStudent(studentId, advisor) {
  if (!mongoose.isValidObjectId(studentId)) throw httpError(400, 'Invalid student ID');
  const student = await User.findById(studentId).select('fullName email studentId role major assignedAdvisor');
  if (!student) throw httpError(404, 'Student not found');
  if (student.role !== 'advising_student') throw httpError(400, 'Target user is not an advising student');
  if (!student.assignedAdvisor || idOf(student.assignedAdvisor) !== idOf(advisor)) {
    throw httpError(403, 'Only the student\'s assigned advisor can manage exit-exam requests');
  }
  return student;
}

async function readRemainingFailedCourses(student) {
  if (!mongoose.isValidObjectId(student.major)) throw httpError(409, 'Student major reference is missing or invalid');
  const courses = await Course.find({ majors: student.major }).select('_id code name courseType isArchived');
  const records = await AcademicRecord.find({ student: student._id, course: { $in: courses.map((course) => course._id) } })
    .select('course status grade');
  return remainingFailedCourses(courses, records);
}

// A pending or approved request leaves no room for another one
function findOpenRequest(studentId) {
  return ExitExamRequest.findOne({ student: studentId, status: { $in: ['PENDING', 'APPROVED'] } }).select('status');
}

// After the Coordinator rejects an exit exam for a course, it cannot be requested again for that course; the advisor
// places the course in the plan instead (#109). Another course can still be requested (TA clarification, 25 November 2026).
async function rejectedCourseBlocker(studentId, course) {
  const rejected = course && await ExitExamRequest.exists({ student: studentId, course: course.id, status: 'REJECTED' });
  return rejected ? `An exit exam for ${course.code} was already rejected, so it cannot be requested again` : null;
}

// #108 - Whether an exit exam can be requested for one of my advising students, and for which course
export async function getExitExamEligibility(req, res) {
  const student = await findAssignedStudent(req.params.studentId, req.user._id);
  const failedCourses = await readRemainingFailedCourses(student);
  const openRequest = await findOpenRequest(student._id);
  const blocker = openRequest
    ? `The student already has ${openRequest.status === 'PENDING' ? 'a pending' : 'an approved'} exit-exam request`
    : exitExamBlocker(failedCourses) ?? await rejectedCourseBlocker(student._id, failedCourses[0]);
  res.json({
    eligible: !blocker,
    reason: blocker,
    course: blocker ? null : failedCourses[0],
    failedCourses,
    reasonTypes: EXIT_EXAM_REASON_TYPES,
  });
}

// #108 - Request an exit exam for an advising student's single remaining failed course
export async function createExitExamRequest(req, res) {
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const student = await findAssignedStudent(value.studentId, req.user._id);
  const openRequest = await findOpenRequest(student._id);
  if (openRequest) {
    return res.status(409).json({ error: `The student already has ${openRequest.status === 'PENDING' ? 'a pending' : 'an approved'} exit-exam request` });
  }
  const failedCourses = await readRemainingFailedCourses(student);
  const blocker = exitExamBlocker(failedCourses, value.courseId) ?? await rejectedCourseBlocker(student._id, failedCourses[0]);
  if (blocker) return res.status(409).json({ error: blocker });

  let request;
  try {
    request = await ExitExamRequest.create({
      student: student._id, course: value.courseId, requestedBy: req.user._id,
      reasonType: value.reasonType, explanation: value.explanation,
    });
  } catch (err) {
    // The unique pending index rejects a concurrent second request
    if (err?.code === 11000) return res.status(409).json({ error: 'The student already has a pending exit-exam request' });
    throw err;
  }
  // #120 - after the request is saved, so a failed notification never undoes it.
  await notifyCoordinators('EXIT_EXAM_REQUESTED', { requestId: request._id, studentId: student._id, advisor: req.user, courseId: value.courseId });
  await request.populate(POPULATE);
  res.status(201).json(serializeRequest(request));
}

// #109, #108 - Coordinator: every request. Advisor: requests of the students currently assigned to them.
export async function listExitExamRequests(req, res) {
  const { error, value } = listQuerySchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const filter = {};
  if (value.status) filter.status = value.status;
  if (req.user.role === 'advisor') {
    const myStudents = await User.find({ role: 'advising_student', assignedAdvisor: req.user._id }).distinct('_id');
    filter.student = { $in: value.studentId ? myStudents.filter((id) => idOf(id) === value.studentId) : myStudents };
  } else if (value.studentId) {
    filter.student = value.studentId;
  }
  const requests = await ExitExamRequest.find(filter).sort({ createdAt: -1 }).populate(POPULATE);
  res.json({ requests: requests.map(serializeRequest) });
}

// #109, #108 - One request, for the Coordinator or the student's assigned advisor
export async function getExitExamRequest(req, res) {
  const request = mongoose.isValidObjectId(req.params.id)
    ? await ExitExamRequest.findById(req.params.id).populate(POPULATE)
    : null;
  if (!request) return res.status(404).json({ error: 'Exit-exam request not found' });
  if (req.user.role === 'advisor') {
    const student = await User.findById(idOf(request.student)).select('assignedAdvisor');
    // Someone else's student is treated as not found
    if (!student?.assignedAdvisor || idOf(student.assignedAdvisor) !== idOf(req.user._id)) {
      return res.status(404).json({ error: 'Exit-exam request not found' });
    }
  }
  res.json(serializeRequest(request));
}

// #109 - Approve or reject a pending exit-exam request with a response note
export async function decideExitExamRequest(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ error: 'Exit-exam request not found' });
  const { error, value } = decisionSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  // Matching the status makes a concurrent second decision fail instead of overwriting the first
  const request = await ExitExamRequest.findOneAndUpdate(
    { _id: req.params.id, status: 'PENDING' },
    { $set: { status: value.decision, responseNote: value.responseNote, decidedBy: req.user._id, decidedAt: new Date() } },
    { returnDocument: 'after', runValidators: true },
  ).populate(POPULATE);
  if (!request) {
    const exists = await ExitExamRequest.exists({ _id: req.params.id });
    return exists
      ? res.status(409).json({ error: 'This exit-exam request has already been decided' })
      : res.status(404).json({ error: 'Exit-exam request not found' });
  }
  // #117 - after the decision is saved, so a failed notification never undoes it.
  await notifyExitExamDecision({ studentId: request.student?._id, decision: value.decision,
    courseCode: request.course?.code, note: value.responseNote });
  res.json(serializeRequest(request));
}

// #115 - Advising student: the status and Coordinator response of exit-exam requests submitted for me
export async function listMyExitExamRequests(req, res) {
  const requests = await ExitExamRequest.find({ student: req.user._id }).sort({ createdAt: -1 }).populate(POPULATE);
  res.json({ requests: requests.map(serializeRequest) });
}

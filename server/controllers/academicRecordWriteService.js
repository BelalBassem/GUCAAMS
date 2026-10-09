import mongoose from 'mongoose';
import AcademicRecord from '../models/academicRecordModel.js';
import User, { STUDENT_ROLES } from '../models/userModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import { calculateStudentGpa, GERMAN_GRADE_TENTHS, normalizeGermanGrade, studentGpaChanges } from '../config/studentGpa.js';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
function requireScaleGrade(value) {
  const grade = normalizeGermanGrade(value);
  if (!Object.hasOwn(GERMAN_GRADE_TENTHS, grade)) fail(400, 'Grade must be on the German grading scale');
  return grade;
}

export async function withAcademicRecordTransaction(work) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session), {
      readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
    });
  } finally {
    await session.endSession();
  }
}

// Acquire a real write conflict before reading history. Even an unchanged GPA
// must serialize with other grade writers, so no concurrent attempt is omitted.
// All academic-record writers must use this lock in their transaction.
export async function lockStudentForAcademicRecords(studentId, session) {
  const student = await User.findOneAndUpdate(
    { _id: studentId, role: { $in: STUDENT_ROLES } },
    { $inc: { __v: 1 } },
    { session, returnDocument: 'after', timestamps: false },
  ).select('_id role gpa advisingReasons major currentSemester');
  if (!student) fail(404, 'Student not found');
  return student;
}

export async function readStudentGpa(studentId, session = null) {
  const records = await AcademicRecord.find({ student: studentId })
    .select('status grade course')
    .populate('course', 'lectureHours tutorialHours labHours')
    .session(session).lean();
  return calculateStudentGpa(records);
}

export async function recalculateLockedStudentGpa(student, session) {
  const totals = await readStudentGpa(student._id, session);
  const changes = studentGpaChanges(student, totals);
  if (Object.keys(changes).length) {
    await User.updateOne({ _id: student._id }, { $set: changes }, { session, runValidators: true });
  }
  return {
    id: student._id,
    gpa: totals.gpa,
    role: changes.role ?? student.role,
    advisingReasons: changes.advisingReasons ?? student.advisingReasons ?? [],
  };
}

function serializeRecord(record) {
  return {
    id: record._id, studentId: record.student, courseId: record.course,
    termId: record.term, status: record.status, grade: record.grade,
  };
}

async function requireRecordReferences(courseId, termId, session) {
  if (!await Course.exists({ _id: courseId }).session(session)) fail(404, 'Course not found');
  if (!await AcademicTerm.exists({ _id: termId }).session(session)) fail(404, 'Term not found');
}

export async function createCompletedAcademicRecord({ studentId, courseId, termId, grade }) {
  grade = requireScaleGrade(grade);
  return withAcademicRecordTransaction(async (session) => {
    const student = await lockStudentForAcademicRecords(studentId, session);
    await requireRecordReferences(courseId, termId, session);
    const record = new AcademicRecord({
      student: studentId, course: courseId, term: termId,
      status: 'completed', grade,
    });
    await record.save({ session });
    const updatedStudent = await recalculateLockedStudentGpa(student, session);
    return { record: serializeRecord(record), student: updatedStudent };
  });
}

export async function setAcademicRecordGrade(recordId, grade) {
  grade = requireScaleGrade(grade);
  return withAcademicRecordTransaction(async (session) => {
    const record = await AcademicRecord.findById(recordId).session(session);
    if (!record) fail(404, 'Academic record not found');
    const student = await lockStudentForAcademicRecords(record.student, session);
    await requireRecordReferences(record.course, record.term, session);
    record.grade = grade;
    record.status = 'completed';
    await record.save({ session });
    const updatedStudent = await recalculateLockedStudentGpa(student, session);
    return { record: serializeRecord(record), student: updatedStudent };
  });
}

import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import { isElective } from '../config/electiveProgress.js';
import { PASSING_GRADES } from '../config/studentGpa.js';
import { assertRegistrationDropAllowed } from '../config/electiveDeclaration.js';
import AcademicRecord from '../models/academicRecordModel.js';
import User, { STUDENT_ROLES } from '../models/userModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import { calculateStudentGpa, GERMAN_GRADE_TENTHS, normalizeGermanGrade } from '../config/studentGpa.js';
import { MAKEUP_GRADES } from '../config/studentGpa.js';
import { withCurriculumTransaction } from '../config/offeringTransactions.js';
import { idOf, dependencyBlocks, expectedTermName, recommendedSemester } from '../config/studentStanding.js';
import { readStandingContext, recalculateLockedStudentStanding } from './studentStandingService.js';
import { deriveTermDetails } from '../config/termDetails.js';
import { warnIfProbationStreak } from './probationWarningService.js';

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
function requireScaleGrade(value) {
  const grade = normalizeGermanGrade(value);
  if (!Object.hasOwn(GERMAN_GRADE_TENTHS, grade)) fail(400, 'Grade must be on the German grading scale');
  return grade;
}

export async function withAcademicRecordTransaction(work) {
  return withCurriculumTransaction(work);
}

// #118: after a grade or makeup commits, check for a second consecutive probation semester (best-effort).
async function warnAfterCommit(work) {
  const result = await work;
  await warnIfProbationStreak(result.record.studentId);
  return result;
}

const STUDENT_STANDING_FIELDS = '_id studentId role isActive gpa academicStanding advisingReasons advisingEvidence standingConfigurationIssues classificationHistory major currentSemester assignedAdvisor';

// Acquire a real write conflict before reading history. Even an unchanged GPA
// must serialize with other grade writers, so no concurrent attempt is omitted.
// All academic-record writers must use this lock in their transaction.
export async function lockStudentForAcademicRecords(studentId, session) {
  const student = await User.findOneAndUpdate(
    { _id: studentId, role: { $in: STUDENT_ROLES } },
    { $inc: { __v: 1 } },
    { session, returnDocument: 'after', timestamps: false },
  ).select(STUDENT_STANDING_FIELDS);
  if (!student) fail(404, 'Student not found');
  return student;
}

// Cohort assignment takes the same student write locks in one command. Read
// history only after these increments so concurrent grade writers still conflict.
export async function lockStudentsForAcademicRecords(studentIds, session) {
  const ids = [...new Set(studentIds.map(idOf))].sort();
  if (!ids.length) return [];
  const filter = { _id: { $in: ids }, role: { $in: STUDENT_ROLES } };
  const result = await User.updateMany(filter, { $inc: { __v: 1 } }, { session, timestamps: false });
  if (result.matchedCount !== ids.length) fail(409, 'A student changed; reload the cohort and try again');
  const students = await User.find(filter).select(STUDENT_STANDING_FIELDS).sort({ _id: 1 }).session(session);
  if (students.length !== ids.length) fail(409, 'A student changed; reload the cohort and try again');
  return students;
}

export async function readStudentGpa(studentId, session = null) {
  const records = await AcademicRecord.find({ student: studentId })
    .select('status grade course')
    .populate('course', 'lectureHours tutorialHours labHours')
    .session(session).lean();
  return calculateStudentGpa(records);
}

export async function recalculateLockedStudentGpa(student, session) {
  return recalculateLockedStudentStanding(student, session);
}

function serializeRecord(record) {
  return {
    id: record._id, studentId: record.student, courseId: record.course,
    termId: record.term, originTermId: record.originTerm, status: record.status, grade: record.grade,
    courseworkGrade: record.courseworkGrade, assessmentHistory: record.assessmentHistory,
    gradeCorrections: record.gradeCorrections,
  };
}

export async function enrollmentOrigin(student, courseId, term, session) {
  const rows = await AcademicRecord.find({ student: student._id, course: courseId }).select('term originTerm').session(session).lean();
  const evidence = (student.advisingEvidence ?? []).find((item) => item.courseId === idOf(courseId) && item.originTermId);
  const termIds = [...rows.flatMap((row) => [row.term, row.originTerm]).filter(Boolean), ...(evidence ? [evidence.originTermId] : []), term._id];
  if (!rows.length && !evidence) {
    const courses = await Course.find({ _id: courseId }).session(session).lean();
    const course = courses.find((row) => idOf(row) === idOf(courseId));
    const semester = course ? recommendedSemester(course, student.major) : null;
    if (Number.isInteger(semester) && semester > 0 && semester <= student.currentSemester && ['CORE', 'HUMA'].includes(String(course.courseType).toUpperCase())) {
      const name = expectedTermName(student, semester);
      const expected = (await AcademicTerm.find({ name }).session(session).lean()).find((row) => row.name === name);
      if (expected && new Date(expected.termStart) < new Date(term.termStart)) termIds.push(expected._id);
    }
  }
  const terms = await AcademicTerm.find({ _id: { $in: termIds } }).session(session).lean();
  return terms.sort((a, b) => new Date(a.termStart) - new Date(b.termStart))[0]?._id ?? term._id;
}

async function requireRecordReferences(courseId, termId, session) {
  if (!await Course.exists({ _id: courseId }).session(session)) fail(404, 'Course not found');
  if (!await AcademicTerm.exists({ _id: termId }).session(session)) fail(404, 'Term not found');
}

export async function createCompletedAcademicRecord({ studentId, courseId, termId, grade, status, courseworkGrade }, { asOf = new Date() } = {}) {
  status ??= grade ? 'completed' : 'in-progress';
  if (!['completed', 'in-progress'].includes(status)) fail(400, 'Invalid enrollment status');
  if (status === 'completed') grade = requireScaleGrade(grade);
  else if (grade !== undefined) fail(400, 'In-progress registrations cannot have a final grade');
  return warnAfterCommit(withAcademicRecordTransaction(async (session) => {
    const student = await lockStudentForAcademicRecords(studentId, session);
    await requireRecordReferences(courseId, termId, session);
    const enrollmentTerm = await AcademicTerm.findById(termId).session(session);
    if (status === 'completed' && asOf < new Date(enrollmentTerm.termStart)) fail(400, 'A future enrollment cannot have a completed result');
    if (enrollmentTerm.makeupAttemptNumber || !['Winter', 'Spring', 'Summer Round 1', 'Summer Round 2'].includes(deriveTermDetails(enrollmentTerm.name)?.season)) {
      fail(400, 'Makeup results must be attached to an existing enrollment, not a separate academic record');
    }
    const record = new AcademicRecord({
      student: studentId, course: courseId, term: termId,
      originTerm: await enrollmentOrigin(student, courseId, enrollmentTerm, session),
      status, grade, courseworkGrade,
      ...(grade ? { assessmentHistory: [{ attemptNumber: 0, term: termId, grade, recordedAt: asOf }] } : {}),
    });
    if (status === 'in-progress') await validateEnrollment(student, [record], termId, session, asOf);
    await record.save({ session });
    const updatedStudent = await recalculateLockedStudentStanding(student, session, { asOf, trigger: 'GRADE_CHANGE' });
    return { record: serializeRecord(record), student: updatedStudent };
  }));
}

export async function setAcademicRecordGrade(recordId, grade, { courseworkGrade, actorId, asOf = new Date() } = {}) {
  grade = requireScaleGrade(grade);
  return warnAfterCommit(withAcademicRecordTransaction(async (session) => {
    const { student, record } = await lockedRecord(recordId, session);
    await requireRecordReferences(record.course, record.term, session);
    materializeHistory(record, asOf);
    const latest = record.assessmentHistory?.at(-1);
    if (latest && latest.grade !== grade) {
      record.gradeCorrections ??= [];
      record.gradeCorrections.push({ attemptNumber: latest.attemptNumber, oldGrade: latest.grade,
        newGrade: grade, correctedAt: asOf, correctedBy: actorId });
      latest.grade = grade;
    } else if (!latest) record.assessmentHistory = [{ attemptNumber: 0, term: record.term, grade, recordedAt: asOf }];
    record.grade = grade;
    if (courseworkGrade !== undefined) record.courseworkGrade = courseworkGrade;
    record.status = 'completed';
    await record.save({ session });
    const updatedStudent = await recalculateLockedStudentStanding(student, session, { asOf, trigger: 'GRADE_CHANGE' });
    return { record: serializeRecord(record), student: updatedStudent };
  }));
}

async function lockedRecord(recordId, session) {
  const pointer = await AcademicRecord.findById(recordId).session(session);
  if (!pointer) fail(404, 'Academic record not found');
  const student = await lockStudentForAcademicRecords(pointer.student, session);
  // Read mutable history only after acquiring the shared student lock.
  const record = await AcademicRecord.findById(recordId).session(session);
  if (!record || idOf(record.student) !== idOf(student)) fail(409, 'Academic record changed; retry');
  return { student, record };
}
function materializeHistory(record, asOf) {
  if (!record.assessmentHistory?.length && record.grade) {
    record.assessmentHistory = [{ attemptNumber: 0, term: record.term,
      grade: requireScaleGrade(record.grade), recordedAt: record.createdAt ?? asOf }];
  }
}
export async function validateEnrollment(student, staged, termId, session, asOf) {
  const context = await readStandingContext(student._id, session);
  const term = context.terms.find((row) => idOf(row) === idOf(termId));
  if (!term || term.isArchived || term.makeupAttemptNumber) fail(400, 'A non-archived regular enrollment term is required');
  if (asOf > new Date(new Date(term.teachingStart).getTime() + 14 * 86400000)) fail(409, 'The two-week add deadline has passed');
  const byId = new Map(context.terms.map((row) => [idOf(row), row]));
  for (const row of staged) {
    const course = context.courses.find((entry) => idOf(entry) === idOf(row.course));
    if (!course || course.isArchived || !course.majors.some((id) => idOf(id) === idOf(student.major))) fail(400, 'Course is not available for the student major');
    if (isElective(course) && context.records.some((row) => idOf(row.course) === idOf(course)
      && row.status === 'completed' && PASSING_GRADES.includes(normalizeGermanGrade(row.grade)))) fail(409, 'A passed elective cannot be retaken');
    if (dependencyBlocks(course, term, [...context.records, ...staged], context.approvals, byId).length) {
      fail(409, 'Prerequisites/corequisites require completion, concurrent registration or an approved exception');
    }
  }
}
export async function createEnrollments({ studentId, termId, courseIds }, { asOf = new Date() } = {}) {
  return withAcademicRecordTransaction(async (session) => {
    const student = await lockStudentForAcademicRecords(studentId, session);
    const term = await AcademicTerm.findById(termId).session(session);
    if (!term) fail(404, 'Term not found');
    const records = [];
    for (const course of courseIds) records.push(new AcademicRecord({ student: studentId, course, term: termId,
      originTerm: await enrollmentOrigin(student, course, term, session), status: 'in-progress' }));
    await validateEnrollment(student, records, termId, session, asOf);
    for (const record of records) await record.save({ session });
    return { records: records.map(serializeRecord), student: await recalculateLockedStudentStanding(student, session, { asOf, trigger: 'ENROLLMENT' }) };
  });
}
export async function addMakeupResult(recordId, { attemptNumber, termId, grade }, { asOf = new Date() } = {}) {
  grade = requireScaleGrade(grade);
  if (![1, 2].includes(attemptNumber)) fail(400, 'Makeup attempt must be 1 or 2');
  return warnAfterCommit(withAcademicRecordTransaction(async (session) => {
    const { student, record } = await lockedRecord(recordId, session);
    materializeHistory(record, asOf);
    if (record.status !== 'completed' || !MAKEUP_GRADES.includes(record.grade)) fail(409, 'This grade is not eligible for a makeup');
    const terms = await AcademicTerm.find({}).session(session).lean();
    const term = terms.find((row) => idOf(row) === idOf(termId));
    const origin = terms.find((row) => idOf(row) === idOf(record.term));
    if (!term || term.makeupAttemptNumber !== attemptNumber
      || !term.makeupForTerms?.some((id) => idOf(id) === idOf(record.term))) fail(400, 'Makeup term does not match this enrollment and attempt');
    const latest = record.assessmentHistory.at(-1);
    if (latest.attemptNumber >= attemptNumber) fail(409, 'This attempt was already recorded or is out of order');
    const previous = terms.find((row) => idOf(row) === idOf(latest.term));
    const first = terms.find((row) => row.makeupAttemptNumber === 1 && row.makeupForTerms?.some((id) => idOf(id) === idOf(record.term)));
    if (!origin || !previous || new Date(term.termStart) <= new Date(previous.termEnd) || asOf < new Date(term.termStart)
      || (attemptNumber === 2 && latest.attemptNumber === 0 && (!first || asOf <= new Date(first.termEnd)))) {
      fail(409, 'Makeup assessment dates or attempt order are invalid');
    }
    record.assessmentHistory.push({ attemptNumber, term: termId, grade, recordedAt: asOf });
    record.grade = grade;
    await record.save({ session });
    return { record: serializeRecord(record), student: await recalculateLockedStudentStanding(student, session, { asOf, trigger: 'MAKEUP' }) };
  }));
}
export async function dropAcademicRegistration(recordId, { asOf = new Date() } = {}) {
  return withAcademicRecordTransaction(async (session) => {
    const { student, record } = await lockedRecord(recordId, session);
    const term = await AcademicTerm.findById(record.term).session(session);
    assertRegistrationDropAllowed(record, term, asOf);
    await AcademicRecord.deleteOne({ _id: record._id }, { session });
    await ElectiveDeclaration.updateMany({ 'selections.academicRecord': record._id },
      { $pull: { selections: { academicRecord: record._id } }, $inc: { revision: 1, __v: 1 } }, { session });
    return { deletedCount: 1, student: await recalculateLockedStudentStanding(student, session, { asOf, trigger: 'DROP' }) };
  });
}

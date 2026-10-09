import AcademicRecord from '../models/academicRecordModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import Major from '../models/majorModel.js';
import { calculateStudentStanding, recommendedSemester, standingChanges, idOf } from '../config/studentStanding.js';

// Enrich stored evidence for detail views without recalculating or writing
// standing. The catalogue supplies the student's actual curriculum semester.
export async function readAdvisingCourseEvidence(student) {
  const evidence = student.advisingEvidence ?? [];
  if (!evidence.length) return [];
  const ids = [...new Set(evidence.map((item) => idOf(item.courseId)))].filter((id) => /^[a-f\d]{24}$/i.test(id));
  const courses = ids.length ? await Course.find({ _id: { $in: ids } })
    .select('_id majors recommendedSemesters').lean() : [];
  const byId = new Map(courses.map((course) => [idOf(course), course]));
  return evidence.map((item) => {
    const course = byId.get(idOf(item.courseId));
    return { ...item, recommendedSemester: course ? recommendedSemester(course, student.majorId ?? student.major) : null };
  });
}

export async function readStandingContext(studentId, session = null) {
  const studentFilter = Array.isArray(studentId) ? { $in: studentId } : studentId;
  const queries = {
    majors: () => Major.find({}).session(session).lean(),
    courses: () => Course.find({}).session(session).lean(),
    terms: () => AcademicTerm.find({}).session(session).lean(),
    records: () => AcademicRecord.find({ student: studentFilter }).session(session).lean(),
    approvals: () => PrerequisiteApproval.find({ student: studentFilter, revokedAt: { $exists: false } }).session(session).lean(),
  };
  const context = {};
  if (session) for (const [key, read] of Object.entries(queries)) context[key] = await read();
  else await Promise.all(Object.entries(queries).map(async ([key, read]) => { context[key] = await read(); }));
  return context;
}
export async function readStudentStanding(student, session = null, options = {}) {
  const { context, knownMajorIds, ...calculationOptions } = options;
  const plain = student.toObject ? student.toObject() : student;
  const input = calculationOptions.resetManualReasons ? { ...plain, advisingReasons: [] } : plain;
  const standing = calculateStudentStanding({ student: input, ...(context ?? await readStandingContext(student._id, session)), ...calculationOptions });
  const majorExists = student.major && (knownMajorIds ? knownMajorIds.has(idOf(student.major)) : await Major.exists({ _id: student.major }).session(session));
  if (!majorExists) {
    standing.standingConfigurationIssues.push('Student major does not exist');
    standing.standingConfigurationIssues.sort();
  }
  return standing;
}
export async function recalculateLockedStudentStanding(student, session, options = {}) {
  const standing = await readStudentStanding(student, session, options);
  const changes = standingChanges(student, standing, options);
  if (Object.keys(changes).length) {
    await User.updateOne({ _id: student._id }, { $set: changes }, { session, runValidators: true });
  }
  return { id: student._id, ...standing };
}

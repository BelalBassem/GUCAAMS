import AcademicRecord from '../models/academicRecordModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import Major from '../models/majorModel.js';
import { calculateStudentStanding, standingChanges } from '../config/studentStanding.js';

export async function readStandingContext(studentId, session = null) {
  const [courses, terms, records, approvals] = await Promise.all([
    Course.find({}).session(session).lean(),
    AcademicTerm.find({}).session(session).lean(),
    AcademicRecord.find({ student: studentId }).session(session).lean(),
    PrerequisiteApproval.find({ student: studentId, revokedAt: { $exists: false } }).session(session).lean(),
  ]);
  return { courses, terms, records, approvals };
}
export async function readStudentStanding(student, session = null, options = {}) {
  const plain = student.toObject ? student.toObject() : student;
  const input = options.resetManualReasons ? { ...plain, advisingReasons: [] } : plain;
  const standing = calculateStudentStanding({ student: input, ...await readStandingContext(student._id, session), ...options });
  if (!student.major || !await Major.exists({ _id: student.major }).session(session)) {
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

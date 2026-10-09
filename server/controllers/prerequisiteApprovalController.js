import Joi from 'joi';
import CourseOffering from '../models/courseOfferingModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import { withAcademicRecordTransaction, lockStudentForAcademicRecords } from './academicRecordWriteService.js';
import { readStandingContext, recalculateLockedStudentStanding } from './studentStandingService.js';
import { idOf } from '../config/studentStanding.js';
import { PASSING_GRADES } from '../config/studentGpa.js';

const objectId = Joi.string().hex().length(24).lowercase().required();
const schema = Joi.object({ studentId: objectId, courseId: objectId, prerequisiteId: objectId, termId: objectId,
  basis: Joi.string().valid('PASSING_COURSEWORK', 'INSTRUCTOR_EXEMPTION').required() }).unknown(false).required();
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
function handle(error, res, next) {
  if (error.code === 11000) return res.status(409).json({ error: 'An active approval already exists' });
  if (error.status) return res.status(error.status).json({ error: error.message });
  return next(error);
}
export async function approvePrerequisite(req, res, next) {
  const parsed = schema.validate(req.body);
  if (parsed.error) return res.status(400).json({ error: parsed.error.details[0].message });
  const body = parsed.value;
  try {
    const result = await withAcademicRecordTransaction(async (session) => {
      const student = await lockStudentForAcademicRecords(body.studentId, session);
      const { courses, terms, records } = await readStandingContext(student._id, session);
      const course = courses.find((row) => idOf(row) === body.courseId);
      const term = terms.find((row) => idOf(row) === body.termId);
      if (!course || course.isArchived || !term || term.isArchived
        || !course.majors.some((id) => idOf(id) === idOf(student.major))
        || !course.prerequisites?.some((id) => idOf(id) === body.prerequisiteId)) fail(400, 'Invalid course, prerequisite or term');
      if (body.basis === 'PASSING_COURSEWORK') {
        if (req.user.role !== 'advisor' || idOf(student.assignedAdvisor) !== idOf(req.user)) fail(403, 'Only the assigned advisor can approve coursework exceptions');
        if (!records.some((row) => idOf(row.course) === body.prerequisiteId && PASSING_GRADES.includes(row.courseworkGrade)
          && terms.some((prior) => idOf(prior) === idOf(row.term) && new Date(prior.termStart) <= new Date(term.termStart)))) fail(409, 'Passing prerequisite coursework is required');
      } else {
        const offering = await CourseOffering.findOne({ course: course._id, term: term._id }).session(session);
        if (!offering?.instructors?.some((entry) => idOf(entry.userId) === idOf(req.user) && entry.instructorType === 'Lecturer')) fail(403, 'Only the offering lecturer can grant an instructor exemption');
      }
      const approval = new PrerequisiteApproval({ student: student._id, course: course._id, prerequisite: body.prerequisiteId,
        term: term._id, basis: body.basis, approvedBy: req.user._id, approvedAt: new Date() });
      await approval.save({ session });
      return { approval, student: await recalculateLockedStudentStanding(student, session, { trigger: 'PREREQUISITE_APPROVAL' }) };
    });
    return res.status(201).json(result);
  } catch (error) { return handle(error, res, next); }
}
export async function revokePrerequisite(req, res, next) {
  if (objectId.validate(req.params.approvalId).error) return res.status(400).json({ error: 'Invalid approval ID' });
  try {
    const result = await withAcademicRecordTransaction(async (session) => {
      const pointer = await PrerequisiteApproval.findById(req.params.approvalId).session(session);
      if (!pointer) fail(404, 'Approval not found');
      const student = await lockStudentForAcademicRecords(pointer.student, session);
      const approval = await PrerequisiteApproval.findById(pointer._id).session(session);
      if (req.user.role !== 'administrator' && idOf(approval.approvedBy) !== idOf(req.user)) fail(403, 'Only the approver or an administrator can revoke this approval');
      if (!approval.revokedAt) {
        approval.revokedAt = new Date(); approval.revokedBy = req.user._id; approval.isActive = false;
        await approval.save({ session });
      }
      return { approval, student: await recalculateLockedStudentStanding(student, session, { trigger: 'PREREQUISITE_REVOCATION' }) };
    });
    return res.json(result);
  } catch (error) { return handle(error, res, next); }
}

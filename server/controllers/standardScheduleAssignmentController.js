import Joi from 'joi';
import Schedule from '../models/scheduleModel.js';
import User from '../models/userModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { withPublishedTemplateReferences } from '../config/offeringReferences.js';
import { evaluateTemplate } from './standardScheduleTemplateValidation.js';
import { resolveNormalStudentMajor } from './normalStudentMajor.js';

const id = Joi.string().hex().length(24).lowercase().required();
const schema = Joi.object({ studentId: id, templateId: id }).required();
const fail = (message) => { throw Object.assign(new Error(message), { status: 409 }); };
const selectedGroups = (courses) => new Map(courses.flatMap((course) => course.groupIds.map((groupId) => [
  `${course.offeringId}:${groupId}`, { offeringId: course.offeringId, groupId },
])));

export async function assignStandardSchedule(req, res, next) {
  const { error, value } = schema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    await Schedule.init();
    const result = await withPublishedTemplateReferences(value.templateId, async (session, template) => {
      const student = await User.findById(value.studentId).session(session);
      if (!student) throw Object.assign(new Error('Student not found'), { status: 404 });
      if (!student.isActive || student.role !== 'normal_student') fail('Assignment requires an active normal student');
      const major = await resolveNormalStudentMajor(student.major, session);
      if (String(major._id) !== String(template.major) || !Number.isInteger(student.currentSemester) || student.currentSemester !== template.semester) {
        fail('Student major and semester must match the template');
      }
      // Also checks the non-archived term and current course/group validity.
      // Coordinator assignments intentionally have no registration/swap deadline.
      const details = await evaluateTemplate(template, session);
      if (!details.readyForPublication) fail('Assignment requires a complete, valid template');
      const existing = await Schedule.findOne({ student: student._id, term: template.term }).session(session);
      if (existing && existing.status !== 'processed') fail('The existing schedule is not a processed standard schedule');
      const courses = template.courses.map((course) => ({ offeringId: course.offeringId, groupIds: [...course.groupIds] }));
      const before = selectedGroups(existing?.courses ?? []);
      const after = selectedGroups(courses);
      if (existing && String(existing.template) === String(template._id) && before.size === after.size && [...before.keys()].every((key) => after.has(key))) {
        return { schedule: existing.toObject(), unchanged: true, created: false };
      }
      const changedOfferingIds = [...new Set([...before.values(), ...after.values()].map((entry) => String(entry.offeringId)))];
      for (const offeringId of changedOfferingIds) {
        const offering = await CourseOffering.findById(offeringId).session(session);
        if (!offering || String(offering.term) !== String(template.term)) fail('An assigned offering is missing or belongs to another term');
        let changed = false;
        for (const [key, entry] of before) {
          if (String(entry.offeringId) !== offeringId || after.has(key)) continue;
          const group = offering.groups.id(entry.groupId);
          if (!group || group.assignedStudentCount < 1) fail('Existing group capacity counts are inconsistent');
          group.assignedStudentCount -= 1; changed = true;
        }
        for (const [key, entry] of after) {
          if (String(entry.offeringId) !== offeringId || before.has(key)) continue;
          const group = offering.groups.id(entry.groupId);
          if (!group || group.assignedStudentCount >= group.maximumCapacity) fail('A selected group has no remaining capacity');
          group.assignedStudentCount += 1; changed = true;
        }
        if (changed) await offering.save({ session });
      }
      const schedule = existing ?? new Schedule({ student: student._id, term: template.term });
      schedule.set({ template: template._id, major: template.major, semester: template.semester,
        studyGroupNumber: template.studyGroupNumber, status: 'processed', courses, assignedBy: req.user._id });
      await schedule.save({ session });
      return { schedule: schedule.toObject(), unchanged: false, created: !existing };
    });
    const { created, ...body } = result;
    delete body.schedule.__v;
    return res.status(created ? 201 : 200).json(body);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (error.code === 11000 || error.name === 'VersionError' || error.hasErrorLabel?.('TransientTransactionError')) {
      return res.status(409).json({ error: 'Concurrent assignment change; reload and try again' });
    }
    if (error.name === 'ValidationError' || error.name === 'CastError') return res.status(400).json({ error: error.message });
    return next(error);
  }
}

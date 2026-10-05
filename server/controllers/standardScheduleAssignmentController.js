import Joi from 'joi';
import Schedule from '../models/scheduleModel.js';
import User from '../models/userModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { withPublishedTemplateReferences } from '../config/offeringReferences.js';
import { evaluateTemplate } from './standardScheduleTemplateValidation.js';
import { resolveNormalStudentMajor } from './normalStudentMajor.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import AcademicTerm from '../models/termModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';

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
        // Count-only writes keep untouched legacy meetings available for audit.
        const deltas = new Map();
        for (const [key, entry] of before) {
          if (String(entry.offeringId) !== offeringId || after.has(key)) continue;
          const group = offering.groups.id(entry.groupId);
          if (!group || group.assignedStudentCount < 1) fail('Existing group capacity counts are inconsistent');
          deltas.set(String(group._id), -1);
        }
        for (const [key, entry] of after) {
          if (String(entry.offeringId) !== offeringId || before.has(key)) continue;
          const group = offering.groups.id(entry.groupId);
          if (!group || group.assignedStudentCount >= group.maximumCapacity) fail('A selected group has no remaining capacity');
          deltas.set(String(group._id), 1);
        }
        for (const [groupId, delta] of deltas) {
          const group = offering.groups.id(groupId);
          const updated = await CourseOffering.updateOne({ _id: offering._id, groups: { $elemMatch: { _id: group._id, assignedStudentCount: group.assignedStudentCount, maximumCapacity: group.maximumCapacity } } },
            { $inc: { 'groups.$.assignedStudentCount': delta, __v: 1 } }, { session });
          if (!updated.matchedCount) fail('Group capacity changed; reload and try again');
        }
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

export async function listStandardScheduleAssignments(req, res, next) {
  const { error, value } = Joi.object({ termId: id }).required().validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    if (!await AcademicTerm.exists({ _id: value.termId })) return res.status(404).json({ error: 'Term not found' });
    // Counts, template validity and capacities use one coordinated snapshot.
    const result = await withOfferingTermTransaction(value.termId, async (session) => {
      const templates = await StandardScheduleTemplate.find({ term: value.termId }).sort({ major: 1, semester: 1, studyGroupNumber: 1 }).session(session);
      const schedules = await Schedule.find({ term: value.termId, status: { $in: ['active', 'processed'] } }).select('_id student template studyGroupNumber status').session(session);
      const summaries = [];
      for (const template of templates) {
        const evaluated = await evaluateTemplate(template, session, { strict: false });
        const selected = evaluated.template.courses.flatMap((course) => course.groups);
        const valid = template.status === 'published' && evaluated.readyForPublication;
        summaries.push({ templateId: template._id, majorId: template.major, semester: template.semester,
          studyGroupNumber: template.studyGroupNumber, status: template.status,
          assignedStudentCount: schedules.filter((schedule) => String(schedule.template) === String(template._id)).length,
          remainingCapacity: valid && selected.length ? Math.max(0, Math.min(...selected.map((group) => group.remainingCapacity))) : null,
          validationIssues: evaluated.validationIssues });
      }
      return { templates: summaries, assignments: schedules.map((schedule) => ({ scheduleId: schedule._id, studentId: schedule.student,
        templateId: schedule.template, studyGroupNumber: schedule.studyGroupNumber, status: schedule.status })) };
    });
    return res.json(result);
  } catch (error) { return next(error); }
}

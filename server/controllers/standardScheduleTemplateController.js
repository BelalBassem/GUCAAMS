import Joi from 'joi';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import { withPublishedOfferingReferences, templateReferenceBlocker } from '../config/offeringReferences.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { evaluateTemplate } from './standardScheduleTemplateValidation.js';
import { deriveTermDetails } from './courseOfferingController.js';
import { serializeGroup } from '../config/teachingTimetable.js';
import Schedule from '../models/scheduleModel.js';
import { applySelectionCapacityChanges, sameSelections } from '../config/scheduleSelections.js';

const objectId = Joi.string().hex().length(24).lowercase();
const createSchema = Joi.object({
  termId: objectId.required(), majorId: objectId.required(),
  semester: Joi.number().integer().min(1).required(),
  studyGroupNumber: Joi.number().integer().min(1).required(),
  courses: Joi.array().items(Joi.object({
    offeringId: objectId.required(), groupIds: Joi.array().items(objectId).unique().default([]),
  })).unique('offeringId').default([]),
}).required();

function fail(status, message) { throw Object.assign(new Error(message), { status }); }

function templateError(error, res, next) {
  if (error.status) return res.status(error.status).json({ error: error.message, ...(error.validationIssues ? { validationIssues: error.validationIssues } : {}) });
  if (error.name === 'VersionError' || error.hasErrorLabel?.('TransientTransactionError')) return res.status(409).json({ error: 'Concurrent template change; reload and try again' });
  if (error.name === 'ValidationError' || error.name === 'CastError') return res.status(400).json({ error: error.message });
  return next(error);
}

function afterSave(details, template) {
  Object.assign(details.template, { status: template.status, offeringIds: template.offeringIds, createdAt: template.createdAt, updatedAt: template.updatedAt });
  return details;
}

async function updateAssignedSchedules(template, session) {
  // Deactivated accounts still hold seats. Archived schedules are historical.
  const schedules = await Schedule.find({ template: template._id, status: { $in: ['active', 'processed'] } }).session(session);
  const courses = template.courses.map((course) => ({ offeringId: course.offeringId, groupIds: [...course.groupIds] }));
  const changes = []; const updates = [];
  for (const schedule of schedules) {
    if (String(schedule.term) !== String(template.term) || String(schedule.major) !== String(template.major) ||
        schedule.semester !== template.semester || schedule.studyGroupNumber !== template.studyGroupNumber) {
      fail(409, 'An assigned schedule does not match the template identity');
    }
    if (sameSelections(schedule.courses, courses)) continue;
    changes.push({ before: schedule.courses.toObject(), after: courses });
    schedule.courses = courses;
    await schedule.validate(); // Derives offeringIds and checks the shared schema.
    updates.push({ updateOne: { filter: { _id: schedule._id, template: template._id, status: schedule.status,
      __v: schedule.__v ?? { $exists: false } }, update: {
      $set: { courses: schedule.courses.toObject(), offeringIds: [...schedule.offeringIds] }, $inc: { __v: 1 },
    } } });
  }
  await applySelectionCapacityChanges(changes, template.term, session);
  if (updates.length) {
    const result = await Schedule.bulkWrite(updates, { session, ordered: true });
    if (result.matchedCount !== updates.length) fail(409, 'An assigned schedule changed; reload and try again');
  }
  return updates.length;
}

export async function listStandardScheduleTemplates(req, res, next) {
  const schema = Joi.object({
    termId: objectId.required(), majorId: objectId,
    semester: Joi.number().integer().min(1), studyGroupNumber: Joi.number().integer().min(1),
    status: Joi.string().valid('draft', 'published', 'archived'),
  });
  const { error, value } = schema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const term = await AcademicTerm.findById(value.termId).select('_id name');
    if (!term) return res.status(404).json({ error: 'Term not found' });
    const filter = { term: term._id, status: value.status ?? { $ne: 'archived' } };
    if (value.majorId) filter.major = value.majorId;
    if (value.semester) filter.semester = value.semester;
    if (value.studyGroupNumber) filter.studyGroupNumber = value.studyGroupNumber;
    const templates = await StandardScheduleTemplate.find(filter).sort({ major: 1, semester: 1, studyGroupNumber: 1, _id: 1 });
    const majors = await Major.find({ _id: { $in: templates.map((template) => template.major) } }).select('_id name');
    const byId = new Map(majors.map((major) => [String(major._id), major]));
    return res.json({ templates: templates.map((template) => {
      const result = template.toObject(); delete result.__v;
      const major = byId.get(String(template.major));
      return { ...result, term: { _id: term._id, name: term.name }, major: major ? { _id: major._id, name: major.name } : null, ...deriveTermDetails(term.name), timezone: 'Africa/Cairo' };
    }) });
  } catch (error) { return templateError(error, res, next); }
}

export async function getStandardScheduleTemplate(req, res, next) {
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid template ID' });
  try {
    const template = await StandardScheduleTemplate.findById(req.params.id);
    if (!template) return res.status(404).json({ error: 'Template not found' });
    return res.json(await evaluateTemplate(template, undefined, { strict: false }));
  } catch (error) { return templateError(error, res, next); }
}

async function changeTemplate(req, res, next, publication) {
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid template ID' });
  const schema = publication
    ? Joi.object({ status: Joi.string().valid('PUBLISHED', 'UNPUBLISHED').required() }).required()
    : Joi.object({ courses: createSchema.extract('courses').required() }).required();
  const { error, value } = schema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const initial = await StandardScheduleTemplate.findById(req.params.id).select('term');
    if (!initial) return res.status(404).json({ error: 'Template not found' });
    const result = await withOfferingTermTransaction(initial.term, async (session) => {
      const template = await StandardScheduleTemplate.findById(req.params.id).session(session);
      if (!template) fail(404, 'Template not found');
      if (template.status === 'archived') fail(409, 'Archived templates cannot be changed');
      if (!publication) {
        if (template.status === 'draft') {
          const blocker = await templateReferenceBlocker(template, session, { requireIntegration: false });
          if (blocker) fail(409, blocker);
        }
        template.courses = value.courses;
        const details = await evaluateTemplate(template, session);
        if (template.status === 'published' && !details.readyForPublication) {
          throw Object.assign(new Error('A published template must remain complete and valid'), { status: 409, validationIssues: details.validationIssues });
        }
        const updatedScheduleCount = template.status === 'published' ? await updateAssignedSchedules(template, session) : 0;
        await template.save({ session });
        return { ...afterSave(details, template), updatedScheduleCount };
      }
      const target = value.status === 'PUBLISHED' ? 'published' : 'draft';
      if (target === template.status) return evaluateTemplate(template, session, { strict: false });
      if (target === 'published') {
        const details = await evaluateTemplate(template, session);
        if (!details.readyForPublication) throw Object.assign(new Error('Complete course/component selections are required before publication'), { status: 409, validationIssues: details.validationIssues });
        template.status = 'published';
        await template.save({ session });
        return afterSave(details, template);
      }
      const blocker = await templateReferenceBlocker(template, session);
      if (blocker) fail(409, blocker);
      template.status = 'draft';
      await template.save({ session });
      return evaluateTemplate(template, session, { strict: false });
    });
    return res.json(result);
  } catch (error) { return templateError(error, res, next); }
}

export const updateStandardScheduleTemplate = (req, res, next) => changeTemplate(req, res, next, false);
export const setStandardScheduleTemplatePublication = (req, res, next) => changeTemplate(req, res, next, true);

export async function standardScheduleTemplateOptions(req, res, next) {
  const schema = Joi.object({ termId: objectId, majorId: objectId, semester: Joi.number().integer().min(1) }).and('termId', 'majorId', 'semester');
  const { error, value } = schema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const terms = await AcademicTerm.find({ isArchived: false }).select('_id name termStart termEnd teachingStart teachingEnd advisingStart advisingEnd scheduleSwapStart scheduleSwapEnd isActive isArchived').sort({ name: 1 });
    const majors = await Major.find().select('_id name').sort({ name: 1 });
    if (!value.termId) return res.json({ terms, majors, offerings: [] });
    if (!terms.some((term) => String(term._id) === value.termId)) return res.status(404).json({ error: 'Term not found or archived' });
    if (!majors.some((major) => String(major._id) === value.majorId)) return res.status(404).json({ error: 'Major not found' });
    const offerings = await CourseOffering.find({
      term: value.termId, publicationStatus: 'published',
      eligibleGroups: { $elemMatch: { major: value.majorId, semester: value.semester } },
    });
    const courses = await Course.find({ _id: { $in: offerings.map((offering) => offering.course) }, isArchived: false });
    const courseById = new Map(courses.map((course) => [String(course._id), course]));
    const results = offerings.filter((offering) => courseById.get(String(offering.course))?.majors.map(String).includes(value.majorId)).map((offering) => {
      const course = courseById.get(String(offering.course));
      return {
        offeringId: offering._id,
        course: { _id: course._id, code: course.code, name: course.name, lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours },
        instructors: offering.instructors,
        groups: offering.groups.map(serializeGroup),
      };
    });
    results.sort((a, b) => a.course.code.localeCompare(b.course.code));
    return res.json({ terms, majors, offerings: results });
  } catch (error) { return next(error); }
}

export async function createStandardScheduleTemplate(req, res, next) {
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    // Ensure the identity index exists before concurrent requests can create duplicates.
    await StandardScheduleTemplate.init();
    const result = await withPublishedOfferingReferences(value.termId, value.courses.map((entry) => entry.offeringId), async (session) => {
      const template = new StandardScheduleTemplate({
        term: value.termId, major: value.majorId, semester: value.semester, studyGroupNumber: value.studyGroupNumber,
        courses: value.courses, createdBy: req.user._id,
      });
      const details = await evaluateTemplate(template, session);
      await template.save({ session });
      // Saving supplies timestamps and derives the protected offeringIds.
      details.template.createdAt = template.createdAt;
      details.template.updatedAt = template.updatedAt;
      details.template.offeringIds = template.offeringIds;
      return details;
    });
    return res.status(201).json(result);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'A template already exists for this term, major, semester and study group' });
    if (error.status) return res.status(error.status).json({ error: error.message });
    if (error.name === 'ValidationError' || error.name === 'CastError') return res.status(400).json({ error: error.message });
    return next(error);
  }
}

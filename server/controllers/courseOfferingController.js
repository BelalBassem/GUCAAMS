import Joi from 'joi';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering, { INSTRUCTOR_TYPES } from '../models/courseOfferingModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { offeringReferenceBlocker } from '../config/offeringReferences.js';
import { deriveTermDetails } from '../config/termDetails.js';
import { generatedOfferingReferenceBlocker } from '../config/generatedScheduleReferences.js';

export { deriveTermDetails };

const objectId = Joi.string().hex().length(24).lowercase();
const instructors = Joi.array().items(Joi.object({
  name: Joi.string().trim().min(1).required(),
  email: Joi.string().trim().lowercase().email(),
  instructorType: Joi.string().valid(...INSTRUCTOR_TYPES).required(),
}).unknown(false)).min(1);
const createSchema = Joi.object({
  courseId: objectId.required(),
  termId: objectId.required(),
  instructors: instructors.required(),
}).unknown(false).required();
const updateSchema = Joi.object({ instructors: instructors.required() }).unknown(false).required();
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export function handleOfferingError(error, res, next) {
  if (error.status) return res.status(error.status).json({ error: error.message });
  if (error.code === 11000) return res.status(409).json({ error: 'A course offering already exists for this course and term' });
  if (['VersionError', 'DocumentNotFoundError'].includes(error.name) || error.hasErrorLabel?.('TransientTransactionError')) {
    return res.status(409).json({ error: 'Offering changed; reload and try again' });
  }
  if (['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) return res.status(400).json({ error: error.message });
  return next(error);
}

export function serializeOffering(offering, course, term) {
  const document = offering.toObject();
  return {
    _id: document._id,
    course: course ? {
      _id: course._id, code: course.code, name: course.name,
      lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours,
    } : null,
    term: term ? { _id: term._id, name: term.name } : null,
    instructors: (document.instructors ?? []).map(({ name, email, instructorType }) => ({
      name, ...(email ? { email } : {}), instructorType,
    })),
    publicationStatus: document.publicationStatus,
    ...(deriveTermDetails(term?.name) ?? { season: null, academicYear: null }),
    timezone: 'Africa/Cairo',
  };
}

export async function offeringMetadata(offering, session, { requireAvailable = false } = {}) {
  const course = await Course.findById(offering.course).session(session);
  const term = await AcademicTerm.findById(offering.term).session(session);
  if (requireAvailable) {
    if (!course || course.isArchived) fail(409, 'A non-archived catalogue course is required');
    if (!term || term.isArchived || !deriveTermDetails(term.name)) fail(409, 'A valid, non-archived academic term is required');
  }
  return { course, term };
}

export function offeringDetails(offering, { course, term }) {
  const warnings = [];
  if (!course) warnings.push('Referenced catalogue course is missing');
  if (!term || !deriveTermDetails(term.name)) warnings.push('Referenced term is missing or does not follow the agreed naming convention');
  return { offering: serializeOffering(offering, course, term), warnings };
}

export async function listCourseOfferings(req, res, next) {
  const { error, value } = Joi.object({ termId: objectId.required() }).unknown(false).required().validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    if (!await AcademicTerm.exists({ _id: value.termId })) fail(404, 'Term not found');
    const offerings = await CourseOffering.find({ term: value.termId });
    const results = [];
    for (const offering of offerings) {
      const { offering: serialized, warnings } = offeringDetails(offering, await offeringMetadata(offering));
      results.push({ ...serialized, warnings });
    }
    results.sort((a, b) => (a.course?.code ?? '').localeCompare(b.course?.code ?? '') || String(a._id).localeCompare(String(b._id)));
    return res.json({ offerings: results });
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function getCourseOffering(req, res, next) {
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid offering ID' });
  try {
    const offering = await CourseOffering.findById(req.params.id);
    if (!offering) fail(404, 'Offering not found');
    return res.json(offeringDetails(offering, await offeringMetadata(offering)));
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function createCourseOffering(req, res, next) {
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    await CourseOffering.init();
    const result = await withOfferingTermTransaction(value.termId, async (session) => {
      const offering = new CourseOffering({ course: value.courseId, term: value.termId, instructors: value.instructors });
      const info = await offeringMetadata(offering, session, { requireAvailable: true });
      await offering.save({ session });
      return offeringDetails(offering, info);
    });
    return res.status(201).json(result);
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function updateCourseOffering(req, res, next) {
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid offering ID' });
  const { error, value } = updateSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const initial = await CourseOffering.findById(req.params.id).select('term');
    if (!initial) fail(404, 'Offering not found');
    const result = await withOfferingTermTransaction(initial.term, async (session) => {
      const offering = await CourseOffering.findById(req.params.id).session(session);
      if (!offering) fail(404, 'Offering not found');
      if (offering.publicationStatus !== 'draft') fail(409, 'Unpublish the offering before updating its instructors');
      const blocker = await generatedOfferingReferenceBlocker(offering, session);
      if (blocker) fail(409, blocker);
      const info = await offeringMetadata(offering, session, { requireAvailable: true });
      offering.set(value);
      await offering.save({ session });
      return offeringDetails(offering, info);
    });
    return res.json(result);
  } catch (error) { return handleOfferingError(error, res, next); }
}

export async function deleteCourseOffering(req, res, next) {
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid offering ID' });
  try {
    const initial = await CourseOffering.findById(req.params.id).select('term');
    if (!initial) fail(404, 'Offering not found');
    await withOfferingTermTransaction(initial.term, async (session) => {
      const offering = await CourseOffering.findById(req.params.id).session(session);
      if (!offering) fail(404, 'Offering not found');
      if (offering.publicationStatus !== 'draft') fail(409, 'Unpublish the offering before deleting it');
      const blocker = await offeringReferenceBlocker(offering, session);
      if (blocker) fail(409, blocker);
      await CourseOffering.deleteOne({ _id: offering._id }, { session });
    });
    return res.status(204).end();
  } catch (error) { return handleOfferingError(error, res, next); }
}

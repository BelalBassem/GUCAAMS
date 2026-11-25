import Joi from 'joi';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering, { INSTRUCTOR_TYPES } from '../models/courseOfferingModel.js';
import User from '../models/userModel.js';
import Major from '../models/majorModel.js';
import { TEACHING_ROLES, normalizeAcademicName, teachingMajorCode } from '../config/teachingMajors.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { offeringReferenceBlocker } from '../config/offeringReferences.js';
import { deriveTermDetails } from '../config/termDetails.js';
import { generatedOfferingReferenceBlocker } from '../config/generatedScheduleReferences.js';

export { deriveTermDetails };

const objectId = Joi.string().hex().length(24).lowercase();
const instructors = Joi.array().items(Joi.object({
  userId: objectId,
  name: Joi.string().trim().min(1),
  email: Joi.string().trim().lowercase().email(),
  instructorType: Joi.string().valid(...INSTRUCTOR_TYPES).required(),
}).or('userId', 'email', 'name').unknown(false)).min(1);
const electiveBlock = Joi.number().integer().min(1);
const createSchema = Joi.object({
  courseId: objectId.required(),
  termId: objectId.required(),
  instructors: instructors.required(),
  electiveBlock,
}).unknown(false).required();
const updateSchema = Joi.object({ instructors, electiveBlock }).min(1).unknown(false).required();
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
      courseType: course.courseType, majors: (course.majors ?? []).map(String), lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours,
    } : null,
    term: term ? { _id: term._id, name: term.name } : null,
    instructors: (document.instructors ?? []).map(({ userId, name, email, instructorType }) => ({
      ...(userId ? { userId: String(userId) } : {}), name, ...(email ? { email } : {}), instructorType,
    })),
    publicationStatus: document.publicationStatus,
    electiveBlock: document.electiveBlock ?? null,
    ...(document.duplicationBatch ? { duplicationBatchId: String(document.duplicationBatch) } : {}),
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

async function resolveInstructors(inputs, course, session) {
  const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lookups = inputs.map((input) => input.userId ? { _id: input.userId }
    : input.email ? { email: input.email }
      : { fullName: new RegExp(`^${input.name.trim().split(/\s+/).map(escapeRegex).join('\\s+')}$`, 'i') });
  const users = await User.find({ role: { $in: TEACHING_ROLES }, isActive: true, $or: lookups })
    .select('_id fullName email role isActive teachingMajor').session(session);
  const majorIds = [...new Set(users.filter((user) => user.teachingMajor).map((user) => String(user.teachingMajor)))];
  const majors = majorIds.length ? await Major.find({ _id: { $in: majorIds } }).select('_id name').session(session) : [];
  const resolved = new Map();
  for (const [index, input] of inputs.entries()) {
    const matches = users.filter((user) => input.userId ? String(user._id) === input.userId
      : input.email ? user.email.toLowerCase() === input.email
        : normalizeAcademicName(user.fullName) === normalizeAcademicName(input.name));
    if (!matches.length) fail(400, `Instructor ${index + 1} must match an active staff, advisor or coordinator account`);
    if (matches.length > 1) fail(400, `Instructor ${index + 1} name is ambiguous; provide userId or email`);
    const user = matches[0];
    const major = majors.find((record) => String(record._id) === String(user.teachingMajor));
    if (!teachingMajorCode(major)) fail(400, `${user.fullName} must have an existing CSEN or DMET teaching major`);
    if (!(course.majors ?? []).some((id) => String(id) === String(user.teachingMajor))) {
      fail(400, `${user.fullName}'s teaching major is not included in this course's majors`);
    }
    const key = `${user._id}:${input.instructorType}`;
    if (resolved.has(key)) fail(400, `Duplicate instructor ${user.fullName} with category ${input.instructorType}`);
    resolved.set(key, { userId: user._id, name: user.fullName, email: user.email, instructorType: input.instructorType });
  }
  return [...resolved.values()];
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
      const offering = new CourseOffering({ course: value.courseId, term: value.termId, electiveBlock: value.electiveBlock });
      const info = await offeringMetadata(offering, session, { requireAvailable: true });
      if (value.instructors) offering.instructors = await resolveInstructors(value.instructors, info.course, session);
      if (value.electiveBlock !== undefined) {
        if (String(info.course.courseType).trim().toUpperCase() !== 'ELECTIVE') fail(400, 'Only elective offerings have a choice block');
        offering.electiveBlock = value.electiveBlock;
      }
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
      if (value.instructors) offering.instructors = await resolveInstructors(value.instructors, info.course, session);
      if (value.electiveBlock !== undefined) {
        if (String(info.course.courseType).trim().toUpperCase() !== 'ELECTIVE') fail(400, 'Only elective offerings have a choice block');
        offering.electiveBlock = value.electiveBlock;
      }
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
      if (offering.duplicationBatch) fail(409, 'This offering is part of an unpublished duplication batch');
      const blocker = await offeringReferenceBlocker(offering, session);
      if (blocker) fail(409, blocker);
      await CourseOffering.deleteOne({ _id: offering._id }, { session });
    });
    return res.status(204).end();
  } catch (error) { return handleOfferingError(error, res, next); }
}

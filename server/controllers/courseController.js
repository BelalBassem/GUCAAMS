import Joi from 'joi';
import mongoose from 'mongoose';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import { withCurriculumTransaction } from '../config/offeringTransactions.js';
import { assertScheduledCourseChangeAllowed } from '../config/generatedScheduleReferences.js';

const objectId = Joi.string().hex().length(24);
const courseFields = {
  code: Joi.string().trim().uppercase().min(1),
  name: Joi.string().trim().min(1),
  lectureHours: Joi.number().integer().min(0),
  tutorialHours: Joi.number().integer().min(0),
  labHours: Joi.number().integer().min(0),
  courseType: Joi.string().trim().min(1),
  recommendedSemesters: Joi.array()
    .items(Joi.object({ major: objectId.required(), semester: Joi.number().integer().min(1).required() }))
    .unique('major')
    .min(1),
  majors: Joi.array().items(objectId).unique().min(1),
  prerequisites: Joi.array().items(objectId).unique(),
  corequisites: Joi.array().items(objectId).unique(),
};

const createCourseSchema = Joi.object(
  Object.fromEntries(
    Object.entries(courseFields).map(([key, schema]) => [
      key,
      ['prerequisites', 'corequisites'].includes(key) ? schema.default([]) : schema.required(),
    ])
  )
);
const updateCourseSchema = Joi.object(courseFields).min(1);

function validateId(id, res) {
  if (mongoose.isValidObjectId(id)) return true;
  res.status(400).json({ error: 'Invalid course ID' });
  return false;
}

function handleError(error, res, next) {
  if (error?.status) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error?.code === 11000) {
    return res.status(409).json({ error: 'A course with this code already exists' });
  }
  if (error?.name === 'ValidationError' || error?.name === 'CastError') {
    return res.status(400).json({ error: error.message });
  }
  return next(error);
}

async function validateReferences({ majorIds, prerequisiteIds, courseId, session }) {
  const majors = await Major.find({ _id: { $in: majorIds } }).select('_id').session(session);
  if (majors.length !== majorIds.length) {
    return 'One or more major IDs are invalid';
  }

  if (courseId && prerequisiteIds.some((id) => String(id) === String(courseId))) {
    return 'A course cannot be its own prerequisite';
  }

  if (prerequisiteIds.length > 0) {
    const prerequisites = await Course.find({ _id: { $in: prerequisiteIds } }).select('_id').session(session);
    if (prerequisites.length !== prerequisiteIds.length) {
      return 'One or more prerequisite course IDs are invalid';
    }
  }

  return null;
}

function withCourseDetails(query) {
  return query
    .populate({
      path: 'majors',
      select: 'name faculty requiredElectivesBySemester',
      populate: { path: 'faculty', select: 'name' },
    })
    .populate({ path: 'prerequisites', select: 'code name isArchived' })
    .populate({ path: 'corequisites', select: 'code name isArchived' });
}

function serializeCourse(course) {
  const result = course.toObject();
  const faculties = new Map();

  for (const major of result.majors ?? []) {
    if (major.faculty) faculties.set(String(major.faculty._id), major.faculty);
  }

  result.faculties = [...faculties.values()];
  return result;
}

export async function listCourses(req, res, next) {
  try {
    const courses = await withCourseDetails(Course.find({ isArchived: false }).sort({ code: 1 }));
    return res.json({ courses: courses.map(serializeCourse) });
  } catch (error) {
    return next(error);
  }
}

export async function getCourse(req, res, next) {
  if (!validateId(req.params.id, res)) return;
  try {
    const course = await withCourseDetails(Course.findOne({ _id: req.params.id, isArchived: false }));
    if (!course) return res.status(404).json({ error: 'Course not found' });
    return res.json({ course: serializeCourse(course) });
  } catch (error) {
    return handleError(error, res, next);
  }
}

export async function createCourse(req, res, next) {
  const { error, value } = createCourseSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const result = await withCurriculumTransaction(async (session) => {
      const invalidReference = await validateReferences({ majorIds: value.majors,
        prerequisiteIds: [...new Set([...value.prerequisites, ...value.corequisites])], session });
      if (invalidReference) return { invalidReference };
      const course = new Course(value);
      await course.save({ session });
      const detailed = await withCourseDetails(Course.findById(course._id)).session(session);
      return { course: serializeCourse(detailed) };
    });
    if (result.invalidReference) return res.status(400).json({ error: result.invalidReference });
    return res.status(201).json(result);
  } catch (createError) {
    return handleError(createError, res, next);
  }
}

export async function updateCourse(req, res, next) {
  if (!validateId(req.params.id, res)) return;
  const { error, value } = updateCourseSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const result = await withCurriculumTransaction(async (session) => {
      const course = await Course.findOne({ _id: req.params.id, isArchived: false }).session(session);
      if (!course) return { missing: true };
      const majorIds = value.majors ?? course.majors.map(String);
      const prerequisiteIds = [...new Set([...(value.prerequisites ?? (course.prerequisites ?? []).map(String)),
        ...(value.corequisites ?? (course.corequisites ?? []).map(String))])];
      const invalidReference = await validateReferences({ majorIds, prerequisiteIds, courseId: course._id, session });
      if (invalidReference) return { invalidReference };
      await assertScheduledCourseChangeAllowed(course, value, session);
      course.set(value);
      await course.save({ session });
      const detailedCourse = await withCourseDetails(Course.findById(course._id)).session(session);
      return { course: serializeCourse(detailedCourse) };
    });
    if (result.missing) return res.status(404).json({ error: 'Course not found' });
    if (result.invalidReference) return res.status(400).json({ error: result.invalidReference });
    return res.json(result);
  } catch (updateError) {
    return handleError(updateError, res, next);
  }
}

export async function archiveCourse(req, res, next) {
  if (!validateId(req.params.id, res)) return;
  try {
    const course = await withCurriculumTransaction(async (session) => {
      const found = await Course.findOne({ _id: req.params.id, isArchived: false }, null, { session });
      if (!found) return null;
      await assertScheduledCourseChangeAllowed(found, { isArchived: true }, session);
      found.isArchived = true;
      await found.save({ session });
      await Course.updateMany(
        { prerequisites: found._id },
        { $pull: { prerequisites: found._id } },
        { session },
      );
      await Course.updateMany({ corequisites: found._id }, { $pull: { corequisites: found._id } }, { session });
      return found;
    });
    if (!course) return res.status(404).json({ error: 'Course not found' });
    return res.status(204).end();
  } catch (error) {
    return handleError(error, res, next);
  }
}

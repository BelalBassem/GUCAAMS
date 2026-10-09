import Joi from 'joi';
import { GERMAN_GRADE_TENTHS } from '../config/studentGpa.js';
import { createCompletedAcademicRecord, setAcademicRecordGrade, addMakeupResult, dropAcademicRegistration, createEnrollments } from './academicRecordWriteService.js';

const objectId = Joi.string().hex().length(24).lowercase();
const grade = Joi.string().trim().uppercase().valid(...Object.keys(GERMAN_GRADE_TENTHS));
const courseworkGrade = Joi.string().trim().uppercase().valid('A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F');
const createSchema = Joi.object({
  studentId: objectId.required(), courseId: objectId.required(), termId: objectId.required(), grade,
  status: Joi.string().valid('completed', 'in-progress'), courseworkGrade,
}).unknown(false).required();
const gradeSchema = Joi.object({ grade: grade.required(), courseworkGrade }).unknown(false).required();

function handleGradeError(error, res, next) {
  if (error.code === 11000) return res.status(409).json({ error: 'An academic record already exists for this student, course and term' });
  if (error.status) return res.status(error.status).json({ error: error.message });
  if (['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) {
    return res.status(400).json({ error: error.message });
  }
  return next(error);
}

export async function createAcademicRecordGrade(req, res, next) {
  const { error, value } = createSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    return res.status(201).json(await createCompletedAcademicRecord(value));
  } catch (writeError) { return handleGradeError(writeError, res, next); }
}

export async function updateAcademicRecordGrade(req, res, next) {
  if (objectId.required().validate(req.params.recordId).error) {
    return res.status(400).json({ error: 'Invalid academic record ID' });
  }
  const { error, value } = gradeSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    return res.json(await setAcademicRecordGrade(req.params.recordId, value.grade, { courseworkGrade: value.courseworkGrade, actorId: req.user?._id }));
  } catch (writeError) { return handleGradeError(writeError, res, next); }
}

export async function createAcademicMakeup(req, res, next) {
  return academicMutation(req, res, next, Joi.object({ attemptNumber: Joi.number().integer().valid(1, 2).required(),
    termId: objectId.required(), grade: grade.required() }).unknown(false).required(),
  (body) => addMakeupResult(req.params.recordId, body), 201);
}
export async function deleteAcademicRegistration(req, res, next) {
  if (objectId.required().validate(req.params.recordId).error) return res.status(400).json({ error: 'Invalid academic record ID' });
  try { return res.json(await dropAcademicRegistration(req.params.recordId)); }
  catch (error) { return handleGradeError(error, res, next); }
}
export async function createAcademicEnrollments(req, res, next) {
  return academicMutation(req, res, next, Joi.object({ studentId: objectId.required(), termId: objectId.required(),
    courseIds: Joi.array().items(objectId.required()).unique().min(1).max(30).required() }).unknown(false).required(), createEnrollments, 201, false);
}
async function academicMutation(req, res, next, schema, work, status, recordIdRequired = true) {
  if (recordIdRequired && objectId.required().validate(req.params.recordId).error) return res.status(400).json({ error: 'Invalid academic record ID' });
  const { error, value } = schema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try { return res.status(status).json(await work(value)); }
  catch (writeError) { return handleGradeError(writeError, res, next); }
}

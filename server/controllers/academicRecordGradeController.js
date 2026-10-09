import Joi from 'joi';
import { GERMAN_GRADE_TENTHS } from '../config/studentGpa.js';
import { createCompletedAcademicRecord, setAcademicRecordGrade } from './academicRecordWriteService.js';

const objectId = Joi.string().hex().length(24).lowercase();
const grade = Joi.string().trim().uppercase().valid(...Object.keys(GERMAN_GRADE_TENTHS)).required();
const createSchema = Joi.object({
  studentId: objectId.required(), courseId: objectId.required(), termId: objectId.required(), grade,
}).unknown(false).required();
const gradeSchema = Joi.object({ grade }).unknown(false).required();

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
    return res.json(await setAcademicRecordGrade(req.params.recordId, value.grade));
  } catch (writeError) { return handleGradeError(writeError, res, next); }
}

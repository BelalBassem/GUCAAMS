import Joi from 'joi';

export const objectId = Joi.string().hex().length(24).lowercase();
export const cohortSchema = Joi.object({
  academicTermId: objectId.required(),
  majorId: objectId.required(),
  semesterNumber: Joi.number().integer().min(1).required(),
}).unknown(false).required();

export const toCohort = ({ academicTermId, majorId, semesterNumber }) => ({
  academicTerm: academicTermId, major: majorId, semesterNumber,
});

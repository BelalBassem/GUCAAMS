import Joi from 'joi';
import * as service from './generatedScheduleTemplateService.js';

const objectId = Joi.string().hex().length(24).lowercase();
const cohort = {
  academicTermId: objectId.required(), majorId: objectId.required(), semesterNumber: Joi.number().integer().min(1).required(),
};
const cohortSchema = Joi.object(cohort).unknown(false).required();
const meeting = Joi.object({
  courseOffering: objectId.required(), room: objectId.required(),
  componentType: Joi.string().valid('LECTURE', 'TUTORIAL', 'LAB').required(),
  instructor: Joi.object({ userId: objectId, name: Joi.string().trim().min(1).required(), email: Joi.string().trim().lowercase().email(),
    instructorType: Joi.string().valid('Lecturer', 'TA Tutorial', 'TA Lab').required() }).unknown(false).required(),
}).unknown(false).allow(null).required();
const slot = Joi.object({ everyWeek: meeting, oddWeeks: meeting, evenWeeks: meeting }).unknown(false).required();
const patchSchema = Joi.object(Object.fromEntries(service.DAY_FIELDS.map((day) => [day, Joi.array().items(slot).length(5)]))).unknown(false).min(1).required();
const toCohort = ({ academicTermId, majorId, semesterNumber }) => ({ academicTerm: academicTermId, major: majorId, semesterNumber });

export function handleTemplateError(error, res, next) {
  if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error.code === 11000) return res.status(409).json({ error: 'Templates already exist for this cohort', code: 'TEMPLATES_EXIST' });
  if (['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) return res.status(400).json({ error: error.message });
  if (error.name === 'VersionError' || error.hasErrorLabel?.('TransientTransactionError')) {
    return res.status(409).json({ error: 'Schedule changed; reload and try again' });
  }
  return next(error);
}

export function templateControllers(kind) {
  return {
    async generate(req, res, next) {
      const { error, value } = cohortSchema.validate(req.body);
      if (error) return res.status(400).json({ error: error.details[0].message });
      try { return res.status(201).json(await service.generateTemplates(kind, toCohort(value))); }
      catch (error) { return handleTemplateError(error, res, next); }
    },
    async list(req, res, next) {
      const { error, value } = cohortSchema.validate(req.query);
      if (error) return res.status(400).json({ error: error.details[0].message });
      try { return res.json(await service.listTemplates(kind, toCohort(value))); }
      catch (error) { return handleTemplateError(error, res, next); }
    },
    async detail(req, res, next) {
      if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid template ID' });
      try { return res.json(await service.getTemplate(kind, req.params.id)); }
      catch (error) { return handleTemplateError(error, res, next); }
    },
    async edit(req, res, next) {
      if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid template ID' });
      const { error, value } = patchSchema.validate(req.body);
      if (error) return res.status(400).json({ error: error.details[0].message });
      try { return res.json(await service.editTemplate(kind, req.params.id, value)); }
      catch (error) { return handleTemplateError(error, res, next); }
    },
    async removeCohort(req, res, next) {
      const { error, value } = cohortSchema.validate(req.query);
      if (error) return res.status(400).json({ error: error.details[0].message });
      try { return res.json(await service.deleteCohortTemplates(toCohort(value))); }
      catch (error) { return handleTemplateError(error, res, next); }
    },
  };
}

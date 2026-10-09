import { Router } from 'express';
import Joi from 'joi';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { cohortSchema, objectId, toCohort } from '../config/generatedScheduleCohort.js';
import { generateElectives, listElectives, getElectiveSchedule, editElectives, publishElectives, deleteElectives } from '../controllers/electiveScheduleService.js';

const position = Joi.object({ day: Joi.string().valid('saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday').required(), slot: Joi.number().integer().min(1).max(5).required() }).unknown(false);
const component = Joi.object({ room: objectId.required(), instructorId: objectId.required() }).unknown(false);
const edit = Joi.object({ revision: Joi.number().integer().min(0).required(), blocks: Joi.array().min(1).items(Joi.object({
  blockNumber: Joi.number().integer().min(1).required(), lecture: position.required(), tutorial: position.required(),
  options: Joi.array().min(1).items(Joi.object({ courseOffering: objectId.required(), lecture: component.required(), tutorial: component.required() }).unknown(false)).required(),
}).unknown(false)).required() }).unknown(false).required();
const router = Router();
router.use(requireAuth, requireRole('coordinator'));
const handler = (schema, source, run, status = 200) => async (req, res, next) => {
  const { error, value } = schema.validate(req[source]);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try { return res.status(status).json(await run(value)); }
  catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    if (error.code === 11000 || error.name === 'VersionError') return res.status(409).json({ error: 'Schedule changed; reload and try again' });
    return next(error);
  }
};
router.post('/generate', (req, res, next) => handler(cohortSchema, 'body', (value) => generateElectives(toCohort(value)), 201)(req, res, next));
router.post('/publish', (req, res, next) => handler(cohortSchema, 'body', (value) => publishElectives(toCohort(value)))(req, res, next));
router.delete('/cohort', (req, res, next) => handler(cohortSchema, 'query', (value) => deleteElectives(toCohort(value)))(req, res, next));
router.get('/', (req, res, next) => handler(cohortSchema, 'query', (value) => listElectives(toCohort(value)))(req, res, next));
router.get('/:id', (req, res, next) => handler(Joi.object({ id: objectId.required() }), 'params', (value) => getElectiveSchedule(value.id))(req, res, next));
router.patch('/:id', (req, res, next) => {
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid elective schedule ID' });
  return handler(edit, 'body', (value) => editElectives(req.params.id, value))(req, res, next);
});
export default router;

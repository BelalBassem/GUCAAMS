import { Router } from 'express';
import Joi from 'joi';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { getElectiveDeclaration, saveElectiveDeclaration, dropDeclaredElective } from '../controllers/electiveDeclarationService.js';
const router = Router();
const revision = Joi.number().integer().min(0).required();
const body = Joi.object({ revision, selections: Joi.array().max(10).items(Joi.object({
  blockNumber: Joi.number().integer().min(1).required(), offeringId: Joi.string().hex().length(24).lowercase().required(),
}).unknown(false)).required() }).unknown(false).required();
const handle = (work) => async (req, res, next) => {
  try { return res.json(await work(req)); }
  catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    if (error.code === 11000 || error.name === 'VersionError') return res.status(409).json({ error: 'Declaration or registration changed; reload before saving', code: 'DECLARATION_CHANGED' });
    return next(error);
  }
};
router.use(requireAuth);
router.get('/me', requireRole('normal_student', 'advising_student'), handle((req) => getElectiveDeclaration(req.user._id)));
router.put('/me', requireRole('normal_student'), (req, res, next) => {
  const { error, value } = body.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  return handle(() => saveElectiveDeclaration(req.user._id, value))(req, res, next);
});
router.delete('/me/:blockNumber', requireRole('normal_student'), (req, res, next) => {
  const { error, value } = Joi.object({ revision, blockNumber: Joi.number().integer().min(1).required() }).unknown(false)
    .validate({ ...req.query, blockNumber: req.params.blockNumber });
  if (error) return res.status(400).json({ error: error.details[0].message });
  return handle(() => dropDeclaredElective(req.user._id, value.blockNumber, value.revision))(req, res, next);
});
export default router;

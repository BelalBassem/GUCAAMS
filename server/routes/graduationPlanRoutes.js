import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { requireAdvisingMember } from '../middleware/advisingMiddleware.js';
import {
  createGraduationPlan, deleteGraduationPlan, getGraduationPlan, getPlanningOptions, listMyDraftPlans, updateGraduationPlan,
} from '../controllers/graduationPlanController.js';

const router = Router();
const advisor = [requireAuth, requireRole('advisor'), requireAdvisingMember];

router.get('/options/:studentId', ...advisor, getPlanningOptions);
router.get('/drafts', ...advisor, listMyDraftPlans);
router.post('/', ...advisor, createGraduationPlan);
router.get('/:id', ...advisor, getGraduationPlan);
router.put('/:id', ...advisor, updateGraduationPlan);
router.delete('/:id', ...advisor, deleteGraduationPlan);

export default router;

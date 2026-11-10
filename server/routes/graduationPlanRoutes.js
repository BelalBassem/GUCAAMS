import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { requireAdvisingMember } from '../middleware/advisingMiddleware.js';
import {
  createGraduationPlan, decideGraduationPlan, deleteGraduationPlan, getGraduationPlan, getMyGraduationPlan, getPlanningOptions,
  listMyDraftPlans, listSubmittedPlans, submitGraduationPlan, updateGraduationPlan,
} from '../controllers/graduationPlanController.js';

const router = Router();
const advisor = [requireAuth, requireRole('advisor'), requireAdvisingMember];
const advisorOrCoordinator = [requireAuth, requireRole('advisor', 'coordinator')];

router.get('/me', requireAuth, requireRole('advising_student'), getMyGraduationPlan);
router.get('/options/:studentId', ...advisor, getPlanningOptions);
router.get('/drafts', ...advisor, listMyDraftPlans);
router.get('/', ...advisorOrCoordinator, listSubmittedPlans);
router.post('/', ...advisor, createGraduationPlan);
router.get('/:id', ...advisorOrCoordinator, getGraduationPlan);
router.put('/:id', ...advisor, updateGraduationPlan);
router.delete('/:id', ...advisor, deleteGraduationPlan);
router.post('/:id/submit', ...advisor, submitGraduationPlan);
router.patch('/:id/decision', requireAuth, requireRole('coordinator'), decideGraduationPlan);

export default router;

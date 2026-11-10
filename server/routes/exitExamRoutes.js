import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { requireAdvisingMember } from '../middleware/advisingMiddleware.js';
import {
  createExitExamRequest, decideExitExamRequest, getExitExamEligibility, getExitExamRequest,
  listExitExamRequests, listMyExitExamRequests,
} from '../controllers/exitExamController.js';

const router = Router();

router.get('/me', requireAuth, requireRole('advising_student'), listMyExitExamRequests);
router.get('/eligibility/:studentId', requireAuth, requireRole('advisor'), requireAdvisingMember, getExitExamEligibility);
router.get('/', requireAuth, requireRole('advisor', 'coordinator'), listExitExamRequests);
router.post('/', requireAuth, requireRole('advisor'), requireAdvisingMember, createExitExamRequest);
router.get('/:id', requireAuth, requireRole('advisor', 'coordinator'), getExitExamRequest);
router.patch('/:id/decision', requireAuth, requireRole('coordinator'), decideExitExamRequest);

export default router;

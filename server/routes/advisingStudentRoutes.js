import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { assignAdvisor, getMyAdvisor } from '../controllers/advisingStudentController.js';

const router = Router();

router.get('/me/advisor', requireAuth, requireRole('advising_student'), getMyAdvisor);
router.put('/:id/advisor', requireAuth, requireRole('coordinator'), assignAdvisor);

export default router;

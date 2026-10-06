import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { requireAdvisingMember } from '../middleware/advisingMiddleware.js';
import { assignAdvisor, getMyAdvisor, listAdvisingStudents } from '../controllers/advisingStudentController.js';

const router = Router();

router.get('/', requireAuth, requireRole('advisor'), requireAdvisingMember, listAdvisingStudents);
router.get('/me/advisor', requireAuth, requireRole('advising_student'), getMyAdvisor);
router.put('/:id/advisor', requireAuth, requireRole('coordinator'), assignAdvisor);

export default router;

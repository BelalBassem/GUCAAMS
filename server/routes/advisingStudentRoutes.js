import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { requireAdvisingMember } from '../middleware/advisingMiddleware.js';
import { assignAdvisor, unassignAdvisor, getAdvisingStudent, getFilterOptions, getMyAdvisor, listAdvisingStudents } from '../controllers/advisingStudentController.js';

const router = Router();

router.get('/', requireAuth, requireRole('advisor'), requireAdvisingMember, listAdvisingStudents);
router.get('/filter-options', requireAuth, requireRole('advisor'), requireAdvisingMember, getFilterOptions);
router.get('/me/advisor', requireAuth, requireRole('advising_student'), getMyAdvisor);
router.get('/:id', requireAuth, requireRole('advisor'), requireAdvisingMember, getAdvisingStudent);
router.put('/:id/advisor', requireAuth, requireRole('coordinator'), assignAdvisor);
router.delete('/:id/advisor', requireAuth, requireRole('coordinator'), unassignAdvisor);

export default router;

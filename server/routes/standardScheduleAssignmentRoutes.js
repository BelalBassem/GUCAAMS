import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { assign, list, unassign } from '../controllers/generatedScheduleAssignmentController.js';

const router = Router();
router.use(requireAuth, requireRole('coordinator'));
router.get('/', list);
router.post('/', assign);
router.delete('/cohort', unassign);
router.delete('/:studentId', unassign);
export default router;

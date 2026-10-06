import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { assignStandardSchedule, listStandardScheduleAssignments } from '../controllers/standardScheduleAssignmentController.js';

const router = Router();
router.get('/', requireAuth, requireRole('coordinator'), listStandardScheduleAssignments);
router.post('/', requireAuth, requireRole('coordinator'), assignStandardSchedule);
export default router;

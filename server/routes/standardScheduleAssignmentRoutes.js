import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { assignStandardSchedule } from '../controllers/standardScheduleAssignmentController.js';

const router = Router();
router.post('/', requireAuth, requireRole('coordinator'), assignStandardSchedule);
export default router;

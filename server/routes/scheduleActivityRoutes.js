import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { listScheduleActivityHandler } from '../controllers/scheduleActivityController.js';

const router = Router();
// #123-125: processing and reopening history, newest first, with optional student, action,
// date-range and search filters. Read-only; entries are written only by #81/#82.
router.get('/', requireAuth, requireRole('coordinator', 'administrator'), listScheduleActivityHandler);

export default router;

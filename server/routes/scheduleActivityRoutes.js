import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { exportScheduleActivityHandler, listScheduleActivityHandler } from '../controllers/scheduleActivityController.js';

const router = Router();
const staff = [requireAuth, requireRole('coordinator', 'administrator')];
// #123-125: processing and reopening history, newest first, with optional student, action,
// date-range and search filters. Read-only; entries are written only by #81/#82.
router.get('/', ...staff, listScheduleActivityHandler);
// #126: the same history and filters as a CSV download. Registered before any future
// parameterized route (such as /:id) so "export" is never read as an id.
router.get('/export', ...staff, exportScheduleActivityHandler);

export default router;

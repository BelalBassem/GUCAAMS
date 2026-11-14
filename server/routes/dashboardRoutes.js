import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { getPendingWorkHandler } from '../controllers/dashboardController.js';

const router = Router();
// #122: every student's workflow statuses, blocking steps and requests awaiting action.
router.get('/pending-work', requireAuth, requireRole('coordinator'), getPendingWorkHandler);

export default router;

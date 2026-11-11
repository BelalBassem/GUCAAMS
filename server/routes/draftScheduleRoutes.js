import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createDraftSchedule } from '../controllers/draftScheduleController.js';

const router = Router();

// Capture a trusted receipt time before authentication or any database work.
function captureReceivedAt(req, res, next) {
  req.draftScheduleReceivedAt = new Date();
  next();
}

router.post('/', captureReceivedAt, requireAuth, requireRole('advisor', 'coordinator'), createDraftSchedule);

export default router;

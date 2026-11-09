import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createSwapRequest, updateSwapRequest } from '../controllers/swapRequestController.js';

// Trusted receipt time for the swap window, captured before any asynchronous work.
// Client-supplied timestamps are never read.
function captureReceivedAt(req, res, next) {
  req.swapReceivedAt = new Date();
  next();
}

const router = Router();
router.post('/', captureReceivedAt, requireAuth, requireRole('normal_student'), createSwapRequest);
router.patch('/:id', captureReceivedAt, requireAuth, requireRole('normal_student'), updateSwapRequest);

export default router;

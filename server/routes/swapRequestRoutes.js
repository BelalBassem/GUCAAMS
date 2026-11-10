import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createSwapRequest, updateSwapRequest, getVisibleSwapRequests, completeSwapRequestHandler, getMySwapRequests, withdrawSwapRequestHandler } from '../controllers/swapRequestController.js';

// Trusted receipt time for the swap window, captured before any asynchronous work.
// Client-supplied timestamps are never read.
function captureReceivedAt(req, res, next) {
  req.swapReceivedAt = new Date();
  next();
}

const router = Router();
router.post('/', captureReceivedAt, requireAuth, requireRole('normal_student'), createSwapRequest);
router.patch('/:id', captureReceivedAt, requireAuth, requireRole('normal_student'), updateSwapRequest);
// #36: anonymous OPEN requests the viewer is eligible to see.
router.get('/eligible', captureReceivedAt, requireAuth, requireRole('normal_student'), getVisibleSwapRequests);
// #38: the student's own swap requests and the swaps they completed.
router.get('/me', captureReceivedAt, requireAuth, requireRole('normal_student'), getMySwapRequests);
// #37: complete an eligible OPEN request; the student and the requester swap groups atomically.
router.post('/:id/complete', captureReceivedAt, requireAuth, requireRole('normal_student'), completeSwapRequestHandler);
// #39: withdraw the student's own OPEN request; nothing but the request changes.
router.post('/:id/withdraw', captureReceivedAt, requireAuth, requireRole('normal_student'), withdrawSwapRequestHandler);

export default router;

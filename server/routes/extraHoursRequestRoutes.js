import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  listExtraHoursRequests, listMyExtraHoursRequests, getExtraHoursRequest,
  decideExtraHoursRequest, withdrawExtraHoursRequest,
  requestExtraHoursCancellation, decideExtraHoursCancellation,
  refundExtraHoursCharge, cancelExtraHoursDeferredCharge,
} from '../controllers/extraHoursRequestController.js';
const router = Router();
router.get('/', requireAuth, requireRole('coordinator'), listExtraHoursRequests);
router.get('/me', requireAuth, requireRole('advising_student'), listMyExtraHoursRequests);
router.get('/:id', requireAuth, requireRole('advisor', 'coordinator', 'advising_student'), getExtraHoursRequest);
router.post('/:id/approve', requireAuth, requireRole('coordinator'), decideExtraHoursRequest('APPROVED'));
router.post('/:id/reject', requireAuth, requireRole('coordinator'), decideExtraHoursRequest('REJECTED'));
router.post('/:id/withdraw', requireAuth, requireRole('advisor'), withdrawExtraHoursRequest);
router.post('/:id/cancel-request', requireAuth, requireRole('advising_student'), requestExtraHoursCancellation);
router.post('/:id/cancel-request/approve', requireAuth, requireRole('coordinator'), decideExtraHoursCancellation('APPROVED'));
router.post('/:id/cancel-request/reject', requireAuth, requireRole('coordinator'), decideExtraHoursCancellation('REJECTED'));
router.post('/:id/refund', requireAuth, requireRole('advisor'), refundExtraHoursCharge);
router.post('/:id/cancel-deferred-charge', requireAuth, requireRole('advisor'), cancelExtraHoursDeferredCharge);
export default router;

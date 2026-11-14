import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  listExtraHoursRequests, getExtraHoursRequest, decideExtraHoursRequest, withdrawExtraHoursRequest,
} from '../controllers/extraHoursRequestController.js';
const router = Router();
router.get('/', requireAuth, requireRole('coordinator'), listExtraHoursRequests);
router.get('/:id', requireAuth, requireRole('advisor', 'coordinator'), getExtraHoursRequest);
router.post('/:id/approve', requireAuth, requireRole('coordinator'), decideExtraHoursRequest('APPROVED'));
router.post('/:id/reject', requireAuth, requireRole('coordinator'), decideExtraHoursRequest('REJECTED'));
router.post('/:id/withdraw', requireAuth, requireRole('advisor'), withdrawExtraHoursRequest);
export default router;

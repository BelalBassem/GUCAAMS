import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  decideMandatoryCourseRemovalRequest, getMandatoryCourseRemovalRequest, listMandatoryCourseRemovalRequests,
} from '../controllers/mandatoryCourseRemovalRequestController.js';

const router = Router();
router.use(requireAuth, requireRole('coordinator'));
router.get('/', listMandatoryCourseRemovalRequests);
router.get('/:id', getMandatoryCourseRemovalRequest);
router.post('/:id/approve', decideMandatoryCourseRemovalRequest('APPROVED'));
router.post('/:id/reject', decideMandatoryCourseRemovalRequest('REJECTED'));

export default router;

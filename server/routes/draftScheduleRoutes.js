import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  createDraftSchedule, listDraftMandatoryCourses, saveDraftMandatoryCourses, createMandatoryCourseRemovalRequest,
} from '../controllers/draftScheduleController.js';

const router = Router();

// Capture a trusted receipt time before authentication or any database work.
function captureReceivedAt(req, res, next) {
  req.draftScheduleReceivedAt = new Date();
  next();
}

router.post('/', captureReceivedAt, requireAuth, requireRole('advisor', 'coordinator'), createDraftSchedule);
router.get('/:draftId/mandatory-courses', requireAuth, requireRole('advisor', 'coordinator'), listDraftMandatoryCourses);
router.put('/:draftId/mandatory-courses', requireAuth, requireRole('advisor', 'coordinator'), saveDraftMandatoryCourses);
router.post('/:draftId/mandatory-removal-requests', requireAuth, requireRole('advisor'), createMandatoryCourseRemovalRequest);

export default router;

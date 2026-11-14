import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  createDraftSchedule, listDraftMandatoryCourses, saveDraftMandatoryCourses, createMandatoryCourseRemovalRequest,
} from '../controllers/draftScheduleController.js';
import { findDraftSchedule, getDraftSchedule, getDraftCourseOptions, getDraftCourseSlots,
  putDraftCourseSlots, getDraftValidation, readyDraftSchedule, processDraftSchedule, reopenDraftSchedule, putBachelorProject } from '../controllers/advisingScheduleController.js';
import { listDraftMandatoryRemovalRequests } from '../controllers/mandatoryCourseRemovalRequestController.js';
import { getExtraHoursOptions, createExtraHoursRequest, listDraftExtraHoursRequests } from '../controllers/extraHoursRequestController.js';

const router = Router();

// Capture a trusted receipt time before authentication or any database work.
function captureReceivedAt(req, res, next) {
  req.draftScheduleReceivedAt = new Date();
  next();
}

router.post('/', captureReceivedAt, requireAuth, requireRole('advisor', 'coordinator'), createDraftSchedule);
router.get('/', requireAuth, requireRole('advisor', 'coordinator'), findDraftSchedule);
router.get('/:draftId', requireAuth, requireRole('advisor', 'coordinator'), getDraftSchedule);
router.put('/:draftId/bachelor-project', requireAuth, requireRole('advisor', 'coordinator'), putBachelorProject);
router.get('/:draftId/course-options', requireAuth, requireRole('advisor', 'coordinator'), getDraftCourseOptions);
router.get('/:draftId/courses/:offeringId/slots', requireAuth, requireRole('advisor', 'coordinator'), getDraftCourseSlots);
router.put('/:draftId/courses/:offeringId/slots', requireAuth, requireRole('advisor', 'coordinator'), putDraftCourseSlots);
router.get('/:draftId/validation', requireAuth, requireRole('advisor', 'coordinator'), getDraftValidation);
router.post('/:draftId/ready-for-review', requireAuth, requireRole('advisor', 'coordinator'), readyDraftSchedule);
router.post('/:draftId/process', requireAuth, requireRole('advisor', 'coordinator'), processDraftSchedule);
router.post('/:draftId/reopen', requireAuth, requireRole('advisor', 'coordinator'), reopenDraftSchedule);
router.get('/:draftId/mandatory-courses', requireAuth, requireRole('advisor', 'coordinator'), listDraftMandatoryCourses);
router.put('/:draftId/mandatory-courses', requireAuth, requireRole('advisor', 'coordinator'), saveDraftMandatoryCourses);
router.post('/:draftId/mandatory-removal-requests', requireAuth, requireRole('advisor'), createMandatoryCourseRemovalRequest);
router.get('/:draftId/mandatory-removal-requests', requireAuth, requireRole('advisor', 'coordinator'), listDraftMandatoryRemovalRequests);
router.get('/:draftId/extra-hours/options', requireAuth, requireRole('advisor', 'coordinator'), getExtraHoursOptions);
router.get('/:draftId/extra-hours-requests', requireAuth, requireRole('advisor', 'coordinator'), listDraftExtraHoursRequests);
router.post('/:draftId/extra-hours-requests', requireAuth, requireRole('advisor'), createExtraHoursRequest);

export default router;

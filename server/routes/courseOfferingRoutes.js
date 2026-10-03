import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  createCourseOffering, listCourseOfferings, getCourseOffering,
  updateCourseOffering, updateOfferingGroup, updateOfferingMeeting,
} from '../controllers/courseOfferingController.js';

const router = Router();
router.get('/', requireAuth, requireRole('administrator'), listCourseOfferings);
router.get('/:id', requireAuth, requireRole('administrator'), getCourseOffering);
router.post('/', requireAuth, requireRole('administrator'), createCourseOffering);
router.patch('/:id', requireAuth, requireRole('administrator'), updateCourseOffering);
router.patch('/:id/groups/:groupId', requireAuth, requireRole('administrator'), updateOfferingGroup);
router.patch('/:id/groups/:groupId/meetings/:meetingId', requireAuth, requireRole('administrator'), updateOfferingMeeting);

export default router;

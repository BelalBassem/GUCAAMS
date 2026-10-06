import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { setOfferingPublication } from '../controllers/courseOfferingPublicationController.js';
import {
  createCourseOffering, listCourseOfferings, getCourseOffering,
  updateCourseOffering, updateOfferingGroup, updateOfferingMeeting,
  deleteCourseOffering, deleteOfferingGroup, deleteOfferingMeeting,
  addOfferingGroup, addOfferingMeeting,
} from '../controllers/courseOfferingController.js';

const router = Router();
router.get('/', requireAuth, requireRole('administrator'), listCourseOfferings);
router.get('/:id', requireAuth, requireRole('administrator'), getCourseOffering);
router.post('/', requireAuth, requireRole('administrator'), createCourseOffering);
router.post('/:id/groups', requireAuth, requireRole('administrator'), addOfferingGroup);
router.post('/:id/groups/:groupId/meetings', requireAuth, requireRole('administrator'), addOfferingMeeting);
router.patch('/:id/publication', requireAuth, requireRole('administrator'), setOfferingPublication);
router.patch('/:id', requireAuth, requireRole('administrator'), updateCourseOffering);
router.patch('/:id/groups/:groupId', requireAuth, requireRole('administrator'), updateOfferingGroup);
router.patch('/:id/groups/:groupId/meetings/:meetingId', requireAuth, requireRole('administrator'), updateOfferingMeeting);
router.delete('/:id', requireAuth, requireRole('administrator'), deleteCourseOffering);
router.delete('/:id/groups/:groupId', requireAuth, requireRole('administrator'), deleteOfferingGroup);
router.delete('/:id/groups/:groupId/meetings/:meetingId', requireAuth, requireRole('administrator'), deleteOfferingMeeting);

export default router;

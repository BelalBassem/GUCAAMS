import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { setOfferingPublication } from '../controllers/courseOfferingPublicationController.js';
import { getCourseOfferingSchedule } from '../controllers/courseOfferingScheduleController.js';
import {
  createCourseOffering, listCourseOfferings, getCourseOffering,
  updateCourseOffering, deleteCourseOffering,
} from '../controllers/courseOfferingController.js';

const router = Router();
router.get('/', requireAuth, requireRole('administrator', 'coordinator'), listCourseOfferings);
router.get('/:id/schedule', requireAuth, requireRole('administrator'), getCourseOfferingSchedule);
router.get('/:id', requireAuth, requireRole('administrator'), getCourseOffering);
router.post('/', requireAuth, requireRole('administrator'), createCourseOffering);
router.patch('/:id/publication', requireAuth, requireRole('administrator'), setOfferingPublication);
router.patch('/:id', requireAuth, requireRole('administrator'), updateCourseOffering);
router.delete('/:id', requireAuth, requireRole('administrator'), deleteCourseOffering);

export default router;

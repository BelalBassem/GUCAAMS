import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { setOfferingPublication } from '../controllers/courseOfferingPublicationController.js';
import { getCourseOfferingSchedule } from '../controllers/courseOfferingScheduleController.js';
import {
  createCourseOffering, listCourseOfferings, getCourseOffering,
  updateCourseOffering, deleteCourseOffering,
} from '../controllers/courseOfferingController.js';

import {
  listDuplicationSources, listDuplications, queueDuplication, getDuplication, processDuplication, editDuplication, publishDuplication,
} from '../controllers/offeringDuplicationController.js';

const router = Router();
const admin = [requireAuth, requireRole('administrator')];
router.get('/duplications/sources', ...admin, listDuplicationSources);
router.get('/duplications', ...admin, listDuplications);
router.post('/duplications', ...admin, queueDuplication);
router.get('/duplications/:id', ...admin, getDuplication);
router.post('/duplications/:id/process', ...admin, processDuplication);
router.patch('/duplications/:id', ...admin, editDuplication);
router.post('/duplications/:id/publish', ...admin, publishDuplication);
router.get('/', requireAuth, requireRole('administrator', 'coordinator'), listCourseOfferings);
router.get('/:id/schedule', requireAuth, requireRole('administrator'), getCourseOfferingSchedule);
router.get('/:id', requireAuth, requireRole('administrator'), getCourseOffering);
router.post('/', requireAuth, requireRole('administrator'), createCourseOffering);
router.patch('/:id/publication', requireAuth, requireRole('administrator'), setOfferingPublication);
router.patch('/:id', requireAuth, requireRole('administrator'), updateCourseOffering);
router.delete('/:id', requireAuth, requireRole('administrator'), deleteCourseOffering);

export default router;

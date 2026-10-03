import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createCourseOffering, listCourseOfferings, getCourseOffering } from '../controllers/courseOfferingController.js';

const router = Router();
router.get('/', requireAuth, requireRole('administrator'), listCourseOfferings);
router.get('/:id', requireAuth, requireRole('administrator'), getCourseOffering);
router.post('/', requireAuth, requireRole('administrator'), createCourseOffering);

export default router;

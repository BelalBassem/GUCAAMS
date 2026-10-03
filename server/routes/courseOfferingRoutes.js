import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createCourseOffering } from '../controllers/courseOfferingController.js';

const router = Router();
router.post('/', requireAuth, requireRole('administrator'), createCourseOffering);

export default router;

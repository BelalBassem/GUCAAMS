import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createStandardScheduleTemplate, standardScheduleTemplateOptions } from '../controllers/standardScheduleTemplateController.js';

const router = Router();
router.get('/options', requireAuth, requireRole('coordinator'), standardScheduleTemplateOptions);
router.post('/', requireAuth, requireRole('coordinator'), createStandardScheduleTemplate);
export default router;

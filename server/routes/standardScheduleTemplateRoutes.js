import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  createStandardScheduleTemplate, standardScheduleTemplateOptions,
  listStandardScheduleTemplates, getStandardScheduleTemplate,
  updateStandardScheduleTemplate, setStandardScheduleTemplatePublication,
} from '../controllers/standardScheduleTemplateController.js';

const router = Router();
router.get('/options', requireAuth, requireRole('coordinator'), standardScheduleTemplateOptions);
router.get('/', requireAuth, requireRole('coordinator'), listStandardScheduleTemplates);
router.get('/:id', requireAuth, requireRole('coordinator'), getStandardScheduleTemplate);
router.post('/', requireAuth, requireRole('coordinator'), createStandardScheduleTemplate);
router.patch('/:id', requireAuth, requireRole('coordinator'), updateStandardScheduleTemplate);
router.patch('/:id/publication', requireAuth, requireRole('coordinator'), setStandardScheduleTemplatePublication);
export default router;

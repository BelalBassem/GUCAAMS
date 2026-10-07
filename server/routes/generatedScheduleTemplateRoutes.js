import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { templateControllers } from '../controllers/generatedScheduleTemplateController.js';

export function generatedTemplateRoutes(kind) {
  const router = Router();
  const handlers = templateControllers(kind);
  router.use(requireAuth, requireRole('coordinator'));
  router.post('/generate', handlers.generate);
  router.get('/', handlers.list);
  router.get('/:id', handlers.detail);
  router.patch('/:id', handlers.edit);
  return router;
}

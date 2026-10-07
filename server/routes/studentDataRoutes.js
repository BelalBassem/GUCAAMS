import { Router } from 'express';
import { requireRole } from '../middleware/authMiddleware.js';
import { getStudentPreferences } from '../controllers/preferencesController.js';

const router = Router();

router.get('/:studentId/preferences', requireRole('advisor', 'coordinator'), getStudentPreferences);

export default router;

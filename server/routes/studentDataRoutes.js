import { Router } from 'express';
import { requireRole } from '../middleware/authMiddleware.js';
import { requireAdvisingMember } from '../middleware/advisingMiddleware.js';
import { getStudentPreferences } from '../controllers/preferencesController.js';

const router = Router();

router.get(
  '/:studentId/preferences',
  requireRole('advisor', 'coordinator'),
  (req, res, next) => {
    if (req.user.role === 'advisor') {
      return requireAdvisingMember(req, res, next);
    }
    return next();
  },
  getStudentPreferences
);

export default router;

import { Router } from 'express';
import { requireRole } from '../middleware/authMiddleware.js';
import { requireAdvisingMember } from '../middleware/advisingMiddleware.js';
import { getStudentPreferences } from '../controllers/preferencesController.js';
import { getMandatoryCourseCandidates } from '../controllers/academicRecordController.js';
import { getAdvisingSummary } from '../controllers/advisingSummaryController.js';

const router = Router();

router.get('/:studentId/advising-summary', requireRole('advisor', 'coordinator', 'administrator'), getAdvisingSummary);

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

router.get(
  '/:studentId/mandatory-courses',
  requireRole('advisor', 'coordinator'),
  (req, res, next) => {
    if (req.user.role === 'advisor') {
      return requireAdvisingMember(req, res, next);
    }
    return next();
  },
  getMandatoryCourseCandidates
);

export default router;

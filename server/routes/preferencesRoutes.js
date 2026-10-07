import { Router } from 'express';
import { requireRole } from '../middleware/authMiddleware.js';
import { getMyPreferences, saveMyPreferences } from '../controllers/preferencesController.js';

const router = Router();

router.get('/me', (req, res, next) => {
  if (req.user.role !== 'advising_student') {
    return res.status(403).json({ error: 'Access denied: only advising students can manage their preferences' });
  }
  next();
}, getMyPreferences);

router.put('/me', (req, res, next) => {
  if (req.user.role !== 'advising_student') {
    return res.status(403).json({ error: 'Access denied: only advising students can manage their preferences' });
  }
  next();
}, saveMyPreferences);

export default router;

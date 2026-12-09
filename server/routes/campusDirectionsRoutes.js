import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { interpretCampusDirections } from '../config/campusDirectionsIntent.js';

const router = Router();
const canNavigate = requireRole('normal_student', 'advising_student', 'staff', 'advisor', 'coordinator');

router.post('/interpret', requireAuth, canNavigate, async (req, res) => {
  const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
  if (!transcript || transcript.length > 500) {
    return res.status(400).json({ error: 'Enter a campus directions request of 1 to 500 characters.' });
  }
  return res.json({ intent: await interpretCampusDirections(transcript) });
});

export default router;

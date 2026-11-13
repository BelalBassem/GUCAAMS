import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  completeGoogleCallback, disconnectCalendar, getCalendarStatus, getGoogleAuthUrl, syncCalendar,
} from '../controllers/calendarController.js';

// #116 - Students connect Google Calendar and synchronize their processed schedule
const router = Router();
const student = [requireAuth, requireRole('normal_student', 'advising_student')];

router.get('/status', ...student, getCalendarStatus);
router.get('/google/auth-url', ...student, getGoogleAuthUrl);
router.post('/google/callback', ...student, completeGoogleCallback);
router.post('/sync', ...student, syncCalendar);
router.delete('/', ...student, disconnectCalendar);

export default router;

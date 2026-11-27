import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  getMyRegisteredCourses,
  getMyCourseTimetable,
  getSwapEligibleGroups,
  getStudentSchedule,
  downloadMySchedule
} from '../controllers/scheduleController.js';

const router = Router();

router.get('/download', requireAuth, requireRole('normal_student', 'advising_student'), downloadMySchedule);

// Student's registered courses and slot details (#32, #33)
router.get('/my-courses', requireAuth, (req, res, next) => {
  const role = req.user.role;
  if (role !== 'normal_student' && role !== 'advising_student') {
    return res.status(403).json({ error: 'Access denied: only students can view registered courses' });
  }
  return next();
}, getMyRegisteredCourses);
router.get('/my-courses/:courseId/timetable', requireAuth, requireRole('normal_student', 'advising_student'), getMyCourseTimetable);

// Eligible groups for whole-schedule swap (#34)
router.get('/swap-eligible-groups', requireAuth, (req, res, next) => {
  const role = req.user.role;
  if (role !== 'normal_student') {
    return res.status(403).json({ error: 'Access denied: only normal students can view swap eligible groups' });
  }
  return next();
}, getSwapEligibleGroups);

// View a student's current weekly schedule (#31)
router.get('/view/:studentId', requireAuth, getStudentSchedule);

export default router;

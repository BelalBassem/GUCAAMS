import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { getMyProfile, listStudents, getStudentDetails } from '../controllers/userController.js';

const router = Router();

router.get('/me', requireAuth, getMyProfile);
router.get('/students', requireAuth, requireRole('coordinator', 'administrator'), listStudents);
router.get('/students/:id', requireAuth, requireRole('coordinator', 'administrator'), getStudentDetails);

export default router;

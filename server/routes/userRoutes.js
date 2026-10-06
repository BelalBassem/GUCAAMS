import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { getMyProfile, listStudents } from '../controllers/userController.js';

const router = Router();

router.get('/me', requireAuth, getMyProfile);
router.get('/students', requireAuth, requireRole('coordinator', 'administrator'), listStudents);

export default router;

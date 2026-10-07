import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { getMyProfile, listStudents, getStudentDetails, setAccountStatus, listUsers } from '../controllers/userController.js';

const router = Router();

router.get('/', requireAuth, requireRole('administrator'), listUsers);
router.get('/me', requireAuth, getMyProfile);
router.get('/students', requireAuth, requireRole('coordinator', 'administrator'), listStudents);
router.get('/students/:id', requireAuth, requireRole('coordinator', 'administrator'), getStudentDetails);
router.patch('/:id/status', requireAuth, requireRole('administrator'), setAccountStatus);

export default router;

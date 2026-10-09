import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { getMyProfile, listStudents, getStudentDetails, setAccountStatus, listUsers, updateStudentCohort } from '../controllers/userController.js';

const router = Router();

router.get('/', requireAuth, requireRole('administrator'), listUsers);
router.get('/me', requireAuth, getMyProfile);
router.get('/students', requireAuth, requireRole('coordinator', 'administrator'), listStudents);
router.get('/students/:id', requireAuth, requireRole('coordinator', 'administrator'), getStudentDetails);
router.patch('/students/:id/cohort', requireAuth, requireRole('administrator'), updateStudentCohort);
router.patch('/:id/status', requireAuth, requireRole('administrator'), setAccountStatus);

export default router;

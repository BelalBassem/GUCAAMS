import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createAcademicRecordGrade, updateAcademicRecordGrade, createAcademicMakeup, deleteAcademicRegistration, createAcademicEnrollments } from '../controllers/academicRecordGradeController.js';

const router = Router();
router.use(requireAuth, requireRole('administrator'));
router.post('/', createAcademicRecordGrade);
router.post('/enrollments', createAcademicEnrollments);
router.post('/:recordId/makeups', createAcademicMakeup);
router.delete('/:recordId', deleteAcademicRegistration);
router.patch('/:recordId/grade', updateAcademicRecordGrade);
export default router;

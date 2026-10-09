import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { createAcademicRecordGrade, updateAcademicRecordGrade } from '../controllers/academicRecordGradeController.js';

const router = Router();
router.use(requireAuth, requireRole('administrator'));
router.post('/', createAcademicRecordGrade);
router.patch('/:recordId/grade', updateAcademicRecordGrade);
export default router;

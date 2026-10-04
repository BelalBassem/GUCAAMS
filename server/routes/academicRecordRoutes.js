import { Router } from 'express';
import { requireAuth } from '../middleware/authMiddleware.js';
import { getAcademicHistory } from '../controllers/academicRecordController.js';

const router = Router();

router.get('/:studentId', requireAuth, getAcademicHistory);

export default router;

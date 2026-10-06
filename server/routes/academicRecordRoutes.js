import { Router } from 'express';
import { requireAuth } from '../middleware/authMiddleware.js';
import { getAcademicHistory, getTranscript } from '../controllers/academicRecordController.js';

const router = Router();

// Specific routes must come before parameterized routes to avoid being swallowed
router.get('/transcript/:studentId', requireAuth, getTranscript);
router.get('/:studentId', requireAuth, getAcademicHistory);

export default router;

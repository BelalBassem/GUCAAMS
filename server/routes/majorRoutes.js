import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { listMajors, updateElectiveRequirements } from '../controllers/majorController.js';

const router = Router();

router.get('/', requireAuth, requireRole('administrator', 'coordinator'), listMajors);
router.patch('/:id/elective-requirements', requireAuth, requireRole('administrator'), updateElectiveRequirements);

export default router;

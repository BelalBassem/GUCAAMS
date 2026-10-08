import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { listMajors } from '../controllers/majorController.js';

const router = Router();

router.get('/', requireAuth, requireRole('administrator', 'coordinator'), listMajors);

export default router;

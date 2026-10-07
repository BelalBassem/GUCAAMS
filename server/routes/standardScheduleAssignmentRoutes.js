import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { groupSchedulingUnavailable } from '../middleware/groupSchedulingUnavailable.js';

const router = Router();
router.get('/', requireAuth, requireRole('coordinator'), groupSchedulingUnavailable);
router.post('/', requireAuth, requireRole('coordinator'), groupSchedulingUnavailable);
export default router;

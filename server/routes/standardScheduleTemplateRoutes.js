import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { groupSchedulingUnavailable } from '../middleware/groupSchedulingUnavailable.js';

const router = Router();
router.get('/options', requireAuth, requireRole('coordinator'), groupSchedulingUnavailable);
router.get('/', requireAuth, requireRole('coordinator'), groupSchedulingUnavailable);
router.get('/:id', requireAuth, requireRole('coordinator'), groupSchedulingUnavailable);
router.post('/', requireAuth, requireRole('coordinator'), groupSchedulingUnavailable);
router.patch('/:id', requireAuth, requireRole('coordinator'), groupSchedulingUnavailable);
router.patch('/:id/publication', requireAuth, requireRole('coordinator'), groupSchedulingUnavailable);
export default router;

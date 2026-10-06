import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { addAdvisor, listAdvisors, lookupAdvisor, removeAdvisor } from '../controllers/advisorController.js';

const router = Router();

router.get('/', requireAuth, requireRole('coordinator'), listAdvisors);
router.get('/lookup', requireAuth, requireRole('coordinator'), lookupAdvisor);
router.post('/', requireAuth, requireRole('coordinator'), addAdvisor);
router.delete('/:email', requireAuth, requireRole('coordinator'), removeAdvisor);

export default router;

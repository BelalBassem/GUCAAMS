import express from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { approvePrerequisite, revokePrerequisite } from '../controllers/prerequisiteApprovalController.js';
const router = express.Router();
router.use(requireAuth);
router.post('/', requireRole('advisor', 'staff', 'coordinator'), approvePrerequisite);
router.delete('/:approvalId', requireRole('advisor', 'staff', 'coordinator', 'administrator'), revokePrerequisite);
export default router;

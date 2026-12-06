import express from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { requireLostFoundStaff } from '../middleware/lostFoundMiddleware.js';
import { STUDENT_ROLES } from '../models/userModel.js';
import { getLostFoundAccess } from '../controllers/lostFoundAccessController.js';
import { getAvailableItem, listAvailableItems, registerItem } from '../controllers/lostItemController.js';

// Lost & Found Hub (Sprint 3), mounted at /api/lost-found. Every route requires a signed-in account, then:
// staff routes require the building's Lost & Found worker (the controller also checks the item's building),
// student routes require a student role.
const router = express.Router();
const requireStudent = requireRole(...STUDENT_ROLES);

router.use(requireAuth);

router.get('/me', getLostFoundAccess);

router.post('/items', requireLostFoundStaff, registerItem);
router.get('/items', requireStudent, listAvailableItems);
router.get('/items/:id', requireStudent, getAvailableItem);

export default router;

import express from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { requireLostFoundStaff, requireLostFoundViewer } from '../middleware/lostFoundMiddleware.js';
import { STUDENT_ROLES } from '../models/userModel.js';
import { getLostFoundAccess } from '../controllers/lostFoundAccessController.js';
import { getAvailableItem, listAvailableItems, registerItem } from '../controllers/lostItemController.js';
import { acceptClaim, listMyClaims, listStaffClaims, rejectClaim, submitClaim } from '../controllers/lostItemClaimController.js';
import { getStaffItem, listStaffItems } from '../controllers/lostFoundInventoryController.js';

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

router.post('/items/:id/claims', requireStudent, submitClaim);
router.get('/claims/me', requireStudent, listMyClaims);

// Workers read their own building and Coordinators all four; only the building's worker decides
router.get('/staff/claims', requireLostFoundViewer, listStaffClaims);
router.post('/staff/claims/:id/accept', requireLostFoundStaff, acceptClaim);
router.post('/staff/claims/:id/reject', requireLostFoundStaff, rejectClaim);

// Staff inventory and claimed-item history: workers read their own building, Coordinators all four
router.get('/staff/items', requireLostFoundViewer, listStaffItems);
router.get('/staff/items/:id', requireLostFoundViewer, getStaffItem);

export default router;

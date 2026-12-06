import express from 'express';
import { requireAuth } from '../middleware/authMiddleware.js';
import { getLostFoundAccess } from '../controllers/lostFoundAccessController.js';

// Lost & Found Hub (Sprint 3), mounted at /api/lost-found. Every route requires a signed-in account.
// Item and claim routes are added in later commits, behind requireLostFoundStaff / requireLostFoundViewer
// or the student role checks as each endpoint requires.
const router = express.Router();

router.use(requireAuth);

router.get('/me', getLostFoundAccess);

export default router;

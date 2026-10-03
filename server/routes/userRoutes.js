import { Router } from 'express';
import { requireAuth } from '../middleware/authMiddleware.js';
import { getMyProfile } from '../controllers/userController.js';

const router = Router();

router.get('/me', requireAuth, getMyProfile);

export default router;

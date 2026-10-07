import { Router } from 'express';
import { requireAuth } from '../middleware/authMiddleware.js';
import { listRooms } from '../controllers/roomController.js';

const router = Router();

router.use(requireAuth);
router.get('/', listRooms);

export default router;

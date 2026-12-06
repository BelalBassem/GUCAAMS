import { Router } from 'express';
import { requireAuth } from '../middleware/authMiddleware.js';
import { listRooms } from '../controllers/roomController.js';
import { roomAvailability, roomTimetable } from '../controllers/roomFinderController.js';

const router = Router();

router.use(requireAuth);
router.get('/', listRooms);
// GUC Room Finder (Sprint 3), every signed-in role
router.get('/availability', roomAvailability);
router.get('/:roomId/timetable', roomTimetable);

export default router;

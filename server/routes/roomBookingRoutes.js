import { Router } from 'express';
import { requireAuth } from '../middleware/authMiddleware.js';
import { cancelRoomBooking, createRoomBooking, myRoomBookings } from '../controllers/roomBookingController.js';

// GUC Room Finder (Sprint 3): room bookings. Who may book what is checked in the controller.
const router = Router();

router.use(requireAuth);
router.get('/me', myRoomBookings);
router.post('/', createRoomBooking);
router.delete('/:bookingId', cancelRoomBooking);

export default router;

import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  createSlotChangeRequest, getMySlotChangeOptions, listMySlotChangeRequests, withdrawSlotChangeRequest,
} from '../controllers/slotChangeRequestController.js';

const student = [requireAuth, requireRole('advising_student')];

const router = Router();
// #40: what the student may ask to change now, then submit one request.
router.get('/me/options', ...student, getMySlotChangeOptions);
router.post('/', ...student, createSlotChangeRequest);
// #41: my requests in the active term, with statuses and staff responses.
router.get('/me', ...student, listMySlotChangeRequests);
// #42: withdraw one of my Pending requests.
router.post('/:id/withdraw', ...student, withdrawSlotChangeRequest);

export default router;

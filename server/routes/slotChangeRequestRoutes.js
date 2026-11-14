import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  createSlotChangeRequest, getMySlotChangeOptions, listMySlotChangeRequests, withdrawSlotChangeRequest,
} from '../controllers/slotChangeRequestController.js';
import { getSlotChangeRequestForStaff, listSlotChangeRequests } from '../controllers/slotChangeQueueController.js';
import { approveSlotChangeRequest, rejectSlotChangeRequest } from '../controllers/slotChangeDecisionController.js';

const student = [requireAuth, requireRole('advising_student')];
// Advisors see their assigned students' requests, Coordinators every request.
const staff = [requireAuth, requireRole('advisor', 'coordinator')];

const router = Router();
// #40: what the student may ask to change now, then submit one request.
router.get('/me/options', ...student, getMySlotChangeOptions);
router.post('/', ...student, createSlotChangeRequest);
// #41: my requests in the active term, with statuses and staff responses.
router.get('/me', ...student, listMySlotChangeRequests);
// #42: withdraw one of my Pending requests.
router.post('/:id/withdraw', ...student, withdrawSlotChangeRequest);
// #43-46: the staff list with search (student ID, name, course code) and filters
// (status, Advisor, course, submission date). Registered after /me so it never shadows it.
router.get('/', ...staff, listSlotChangeRequests);
// #46-47: one request with the comparison of its current slot and the alternatives.
router.get('/:id', ...staff, getSlotChangeRequestForStaff);
// #48: decide one Pending request; approval changes only the student's assigned meeting.
router.post('/:id/approve', ...staff, approveSlotChangeRequest);
router.post('/:id/reject', ...staff, rejectSlotChangeRequest);

export default router;

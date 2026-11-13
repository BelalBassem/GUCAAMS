import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  deferMyCharge, getMyCharge, getMyCharges, getMyReceipt, payMyCharge, returnFromGateway,
} from '../controllers/extraHoursPaymentController.js';

// Advising-student settlement of approved extra hours (Mariam, #88, #90-#94, #97).
const router = Router();
const student = [requireAuth, requireRole('advising_student')];

router.get('/me', ...student, getMyCharges);
router.get('/requests/:requestId', ...student, getMyCharge);
router.get('/receipts/:receiptId', ...student, getMyReceipt);
router.post('/requests/:requestId/pay', ...student, payMyCharge);
router.post('/requests/:requestId/gateway-return', ...student, returnFromGateway);
router.post('/requests/:requestId/defer', ...student, deferMyCharge);

export default router;

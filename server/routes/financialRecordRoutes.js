import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import {
  cancelFinancialRecord, getFinancialRecord, listFinancialRecords, refundFinancialRecord,
} from '../controllers/financialRecordController.js';

// Extra-hours financial records for Coordinators and Administrators (Mariam, #98-#102, #127).
const router = Router();
const staff = [requireAuth, requireRole('coordinator', 'administrator')];

router.get('/', ...staff, listFinancialRecords);
router.get('/:recordId', ...staff, getFinancialRecord);
router.post('/:recordId/refund', ...staff, refundFinancialRecord);
router.post('/:recordId/cancel', ...staff, cancelFinancialRecord);

export default router;

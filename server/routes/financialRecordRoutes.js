import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware.js';
import { getFinancialRecord, listFinancialRecords } from '../controllers/financialRecordController.js';

// Extra-hours financial records for Coordinators and Administrators (Mariam, #98-#101, #127).
const router = Router();
const staff = [requireAuth, requireRole('coordinator', 'administrator')];

router.get('/', ...staff, listFinancialRecords);
router.get('/:recordId', ...staff, getFinancialRecord);

export default router;

import { Router } from 'express';
import { getBalance, getTransactionHistory } from '../controllers/walletController.js';
import { requireAuth } from '../middleware/authMiddleware.js';

const router = Router();

// All wallet routes require authentication
router.use(requireAuth);

// #89 - View my wallet balance
router.get('/balance', getBalance);

// #89 - View wallet transaction history
router.get('/transactions', getTransactionHistory);

export default router;

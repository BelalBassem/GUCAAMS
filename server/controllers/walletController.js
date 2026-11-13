import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';

// GET /api/wallet/balance - #89
export async function getBalance(req, res) {
  try {
    const userId = req.user._id;

    // Find the wallet for the user
    let wallet = await Wallet.findOne({ userId });

    // If no wallet exists yet, we treat it as balance 0
    // We don't necessarily create it here to avoid unnecessary DB writes on every read,
    // but we return a consistent response shape.
    if (!wallet) {
      return res.json({
        balance: 0,
        currency: 'EGP',
      });
    }

    res.json({
      balance: wallet.balance,
      currency: wallet.currency,
    });
  } catch (error) {
    console.error('Error fetching wallet balance:', error);
    res.status(500).json({ error: 'Internal server error occurred while fetching balance' });
  }
}

// GET /api/wallet/transactions - #89
export async function getTransactionHistory(req, res) {
  try {
    const userId = req.user._id;

    // Basic pagination
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    const transactions = await WalletTransaction.find({ userId })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit);

    const total = await WalletTransaction.countDocuments({ userId });

    res.json({
      transactions,
      pagination: {
        total,
        page,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Error fetching wallet transactions:', error);
    res.status(500).json({ error: 'Internal server error occurred while fetching transaction history' });
  }
}

import Wallet from '../models/walletModel.js';
import WalletTransaction, { WALLET_RELATED_TYPES } from '../models/walletTransactionModel.js';

// Wallet money movements shared by extra-hours payments (#91) and refunds (#102).
// Both helpers run inside the caller's session, so the balance change, the
// transaction record and the caller's own writes commit or roll back together.
// Amounts are positive; the transaction type gives the direction (#89).

export const walletError = (status, code, message, details = {}) => Object.assign(new Error(message), { status, code, ...details });

function checkMovement({ userId, amount, description, relatedType = null, relatedId = null }) {
  if (!userId) throw walletError(400, 'INVALID_REQUEST', 'A wallet owner is required');
  if (!Number.isFinite(amount) || amount <= 0) throw walletError(400, 'INVALID_AMOUNT', 'The amount must be a positive number');
  if (typeof description !== 'string' || !description.trim()) throw walletError(400, 'INVALID_REQUEST', 'A description is required');
  if (relatedType !== null && !WALLET_RELATED_TYPES.includes(relatedType)) throw walletError(400, 'INVALID_REQUEST', 'Unknown related record type');
  if ((relatedType === null) !== (relatedId === null)) throw walletError(400, 'INVALID_REQUEST', 'relatedType and relatedId go together');
}

async function record(wallet, type, { userId, amount, description, referenceId = null, relatedType = null, relatedId = null }, session) {
  const [transaction] = await WalletTransaction.create([{
    walletId: wallet._id, userId, amount, type, description: description.trim(),
    referenceId: referenceId ?? undefined, balanceAfter: wallet.balance, relatedType, relatedId,
  }], { session });
  return { wallet, transaction };
}

// Takes the whole amount or nothing: payments are never split (#91). The balance
// check and the deduction are one conditional update, so two payments racing for
// the same money cannot both succeed.
export async function debitWallet(movement, session = null) {
  checkMovement(movement);
  const wallet = await Wallet.findOneAndUpdate(
    { userId: movement.userId, balance: { $gte: movement.amount } },
    { $inc: { balance: -movement.amount } },
    { new: true, session },
  );
  if (!wallet) {
    const current = await Wallet.findOne({ userId: movement.userId }).session(session).lean();
    const balance = current?.balance ?? 0;
    throw walletError(409, 'INSUFFICIENT_BALANCE',
      `Your wallet has EGP ${balance}; this payment is EGP ${movement.amount}. Payments can't be split.`,
      { balance, amount: movement.amount });
  }
  return record(wallet, 'debit', movement, session);
}

// Adds money, creating the wallet when the student has none yet (#102 refunds).
export async function creditWallet(movement, session = null) {
  checkMovement(movement);
  const wallet = await Wallet.findOneAndUpdate(
    { userId: movement.userId },
    { $inc: { balance: movement.amount }, $setOnInsert: { currency: 'EGP' } },
    { new: true, upsert: true, session },
  );
  return record(wallet, 'credit', movement, session);
}

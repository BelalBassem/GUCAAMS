import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';
import { creditWallet, debitWallet } from '../controllers/walletService.js';

// Run with: node --import ./test/noDatabase.js --test test/walletService.test.js
// Shared wallet movements for #91 (wallet payment) and #102 (refund to wallet).
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const SESSION = { id: 'session' };
const STUDENT = oid(2);
const CHARGE = oid(9);

function query(value) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['session', 'lean', 'select']) chain[method] = () => chain;
  return chain;
}
function captureCreate(t) {
  const created = [];
  t.mock.method(WalletTransaction, 'create', async (docs, options) => { created.push({ docs, options }); return docs; });
  return created;
}
const payment = (overrides = {}) => ({
  userId: STUDENT, amount: 800, description: 'Extra hours payment', referenceId: 'TXN-1',
  relatedType: 'EXTRA_HOURS_CHARGE', relatedId: CHARGE, ...overrides,
});

test('#91 - a debit is one conditional update that needs the whole amount in the wallet', async (t) => {
  const updates = [];
  t.mock.method(Wallet, 'findOneAndUpdate', async (filter, update, options) => {
    updates.push({ filter, update, options });
    return { _id: oid(1), userId: STUDENT, balance: 170 };
  });
  const created = captureCreate(t);

  const { wallet, transaction } = await debitWallet(payment(), SESSION);

  assert.deepEqual(updates[0].filter, { userId: STUDENT, balance: { $gte: 800 } });
  assert.deepEqual(updates[0].update, { $inc: { balance: -800 } });
  assert.equal(updates[0].options.session, SESSION);
  assert.equal(wallet.balance, 170);
  assert.equal(created[0].options.session, SESSION);
  assert.deepEqual(transaction, {
    walletId: oid(1), userId: STUDENT, amount: 800, type: 'debit', description: 'Extra hours payment',
    referenceId: 'TXN-1', balanceAfter: 170, relatedType: 'EXTRA_HOURS_CHARGE', relatedId: CHARGE,
  });
});

test('#91 - an insufficient balance is refused with 409 and nothing is recorded', async (t) => {
  t.mock.method(Wallet, 'findOneAndUpdate', async () => null);
  t.mock.method(Wallet, 'findOne', () => query({ balance: 500 }));
  const created = captureCreate(t);

  await assert.rejects(debitWallet(payment(), SESSION), (error) => {
    assert.equal(error.status, 409);
    assert.equal(error.code, 'INSUFFICIENT_BALANCE');
    assert.equal(error.balance, 500);
    assert.equal(error.amount, 800);
    return true;
  });
  assert.equal(created.length, 0);
});

test('#91 - a student with no wallet has a balance of 0 and cannot pay', async (t) => {
  t.mock.method(Wallet, 'findOneAndUpdate', async () => null);
  t.mock.method(Wallet, 'findOne', () => query(null));
  captureCreate(t);
  await assert.rejects(debitWallet(payment()), { code: 'INSUFFICIENT_BALANCE', balance: 0 });
});

test('#102 - a credit adds the amount, creating the wallet when missing, and records the new balance', async (t) => {
  const updates = [];
  t.mock.method(Wallet, 'findOneAndUpdate', async (filter, update, options) => {
    updates.push({ filter, update, options });
    return { _id: oid(1), userId: STUDENT, balance: 970 };
  });
  const created = captureCreate(t);

  const { transaction } = await creditWallet(payment({ description: 'Extra hours refund', referenceId: undefined }), SESSION);

  assert.deepEqual(updates[0].filter, { userId: STUDENT });
  assert.deepEqual(updates[0].update, { $inc: { balance: 800 }, $setOnInsert: { currency: 'EGP' } });
  assert.equal(updates[0].options.upsert, true);
  assert.equal(updates[0].options.session, SESSION);
  assert.equal(created[0].options.session, SESSION);
  assert.equal(transaction.type, 'credit');
  assert.equal(transaction.balanceAfter, 970);
  assert.equal(transaction.referenceId, undefined);
});

test('invalid movements are refused before touching the wallet', async (t) => {
  const update = t.mock.method(Wallet, 'findOneAndUpdate', async () => { throw new Error('must not be called'); });
  for (const [overrides, code] of [
    [{ amount: 0 }, 'INVALID_AMOUNT'],
    [{ amount: -5 }, 'INVALID_AMOUNT'],
    [{ amount: Number.NaN }, 'INVALID_AMOUNT'],
    [{ description: '  ' }, 'INVALID_REQUEST'],
    [{ userId: null }, 'INVALID_REQUEST'],
    [{ relatedType: 'OTHER' }, 'INVALID_REQUEST'],
    [{ relatedId: null }, 'INVALID_REQUEST'],
  ]) {
    await assert.rejects(debitWallet(payment(overrides)), { status: 400, code });
    await assert.rejects(creditWallet(payment(overrides)), { status: 400, code });
  }
  assert.equal(update.mock.callCount(), 0);
});

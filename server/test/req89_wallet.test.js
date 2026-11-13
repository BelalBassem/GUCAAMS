import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import WalletTransaction, { WALLET_RELATED_TYPES } from '../models/walletTransactionModel.js';
import { getTransactionHistory } from '../controllers/walletController.js';

// Run with: node --import ./test/noDatabase.js --test test/req89_wallet.test.js
// #89 wallet history: amounts are always positive with a credit/debit type, each entry can
// carry the balance it left and the request or payment it relates to.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const base = (overrides = {}) => ({ walletId: oid(1), userId: oid(2), amount: 800, type: 'debit', description: 'Extra hours payment', ...overrides });

function query(value, calls = []) {
  const chain = { calls, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'sort', 'skip', 'limit']) {
    chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  }
  return chain;
}
const invalid = async (fields) => { try { await new WalletTransaction(fields).validate(); return undefined; } catch (error) { return error; } };
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

test('#89 - a transaction amount must be positive; the type carries the direction', async () => {
  assert.equal((await invalid(base())), undefined);
  for (const amount of [0, -150, Number.NaN]) {
    const error = (await invalid(base({ amount })));
    assert.ok(error?.errors.amount, `amount ${amount} should be rejected`);
  }
});

test('#89 - balanceAfter is stored when given, never negative, and optional for older records', async () => {
  assert.equal((await invalid(base({ balanceAfter: 200 }))), undefined);
  assert.equal((await invalid(base())), undefined);
  assert.ok((await invalid(base({ balanceAfter: -1 })))?.errors.balanceAfter);
});

test('#89 - a transaction may point at an extra-hours charge and nothing else', async () => {
  assert.deepEqual(WALLET_RELATED_TYPES, ['EXTRA_HOURS_CHARGE']);
  assert.equal(await invalid(base({ relatedType: 'EXTRA_HOURS_CHARGE', relatedId: oid(9) })), undefined);
  assert.equal(new WalletTransaction(base()).relatedType, null);
  assert.ok((await invalid(base({ relatedType: 'SOMETHING_ELSE' })))?.errors.relatedType);
});

test('#89 - the history is read for the signed-in user only, newest first with a stable tie-break', async (t) => {
  const calls = [];
  const rows = [{ _id: oid(7), amount: 800, type: 'debit', balanceAfter: 200 }];
  t.mock.method(WalletTransaction, 'find', (filter) => { calls.push(['find', filter]); return query(rows, calls); });
  t.mock.method(WalletTransaction, 'countDocuments', async () => 1);

  const res = response();
  await getTransactionHistory({ user: { _id: oid(2) }, query: { page: '1', limit: '10' } }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls[0], ['find', { userId: oid(2) }]);
  assert.deepEqual(calls.find(([name]) => name === 'sort'), ['sort', { createdAt: -1, _id: -1 }]);
  assert.deepEqual(res.body, { transactions: rows, pagination: { total: 1, page: 1, pages: 1 } });
});

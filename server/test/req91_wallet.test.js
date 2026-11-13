import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import { CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { payMyCharge } from '../controllers/extraHoursPaymentController.js';
import router from '../routes/extraHoursPaymentRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req91_wallet.test.js
// #91 pay the approved extra-hours amount now from the wallet: the whole amount or
// nothing (no split payments), and only one payment can ever succeed.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student' };
const REQUEST_ID = String(oid(50));
const TERM = { _id: oid(5), name: 'Winter 2026' };

function query(value) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = () => chain;
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function call(req = {}) {
  const res = response();
  let nextError;
  await payMyCharge({ user: STUDENT, params: { requestId: REQUEST_ID }, body: { method: 'WALLET' }, ...req }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const approved = (overrides = {}) => ({
  _id: oid(50), student: oid(1), academicTerm: TERM, status: 'APPROVED', totalHours: 2, totalCost: 1600, isPaid: false,
  courses: [{ courseId: oid(30), offeringId: oid(31), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 }],
  decidedAt: new Date('2026-11-12T10:00:00Z'), ...overrides,
});
const awaiting = (overrides = {}) => ({ _id: oid(70), request: oid(50), totalHours: 2, totalAmount: 1600, settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null, attempts: [], ...overrides });

// A fake database for one payment. `charge` is the existing charge (null = none yet).
function setup(t, { request = approved(), charge = awaiting(), balance = 2000, chargeUpdate, requestUpdate } = {}) {
  const log = [];
  const session = { id: 'session', async withTransaction(work) { log.push(['transaction']); return work(); }, async endSession() { log.push(['endSession']); } };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async (filter) => { log.push(['lock', filter._id]); return { matchedCount: 1 }; });
  t.mock.method(ExtraHoursRequest, 'findOne', (filter) => { log.push(['readRequest', filter]); return query(request); });
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(charge));
  t.mock.method(ExtraHoursCharge, 'create', async (docs) => { log.push(['createCharge', docs[0]]); return [{ _id: oid(70), ...docs[0], settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null, attempts: [] }]; });
  t.mock.method(Wallet, 'findOneAndUpdate', async (filter, update, options) => {
    log.push(['debit', filter, update, options.session === session]);
    return balance >= filter.balance.$gte ? { _id: oid(80), userId: oid(1), balance: balance - filter.balance.$gte } : null;
  });
  t.mock.method(Wallet, 'findOne', () => query({ balance }));
  t.mock.method(WalletTransaction, 'create', async (docs, options) => { log.push(['walletTransaction', docs[0], options.session === session]); return [{ _id: oid(90), ...docs[0] }]; });
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', async (filter, update, options) => {
    log.push(['settleCharge', filter, update, options.session === session]);
    return chargeUpdate ? chargeUpdate(filter, update) : { ...awaiting(), ...update.$set, attempts: update.$push.attempts ? [update.$push.attempts] : [] };
  });
  t.mock.method(ExtraHoursRequest, 'updateOne', async (filter, update, options) => {
    log.push(['markPaid', filter, update, options.session === session]);
    return requestUpdate ?? { modifiedCount: 1 };
  });
  return log;
}
const entry = (log, name) => log.find(([step]) => step === name);

test('#91 - the pay route is for signed-in advising students', () => {
  const pay = router.stack.find((layer) => layer.route.path === '/requests/:requestId/pay');
  assert.deepEqual(Object.keys(pay.route.methods), ['post']);
  assert.equal(pay.route.stack.length, 3);
});

test('#91 - paying from the wallet debits the whole amount and settles everything in one term transaction', async (t) => {
  const log = setup(t);
  const res = await call();

  assert.equal(res.statusCode, 200);
  // Same locks as Mazen's approval: curriculum sentinel and the request's term.
  assert.deepEqual([...new Set(log.filter(([step]) => step === 'lock').map(([, id]) => id))], [CURRICULUM_LOCK_ID, String(oid(5))]);
  assert.deepEqual(entry(log, 'readRequest')[1], { _id: REQUEST_ID, student: oid(1), status: 'APPROVED' });

  const [, debitFilter, debitUpdate, debitInSession] = entry(log, 'debit');
  assert.deepEqual(debitFilter, { userId: oid(1), balance: { $gte: 1600 } });
  assert.deepEqual(debitUpdate, { $inc: { balance: -1600 } });
  assert.equal(debitInSession, true);

  const [, walletRow] = entry(log, 'walletTransaction');
  assert.equal(walletRow.type, 'debit');
  assert.equal(walletRow.amount, 1600);
  assert.equal(walletRow.balanceAfter, 400);
  assert.equal(walletRow.relatedType, 'EXTRA_HOURS_CHARGE');
  assert.deepEqual(walletRow.relatedId, oid(70));
  assert.match(walletRow.referenceId, /^TXN-\d{4}-[0-9A-F]{8}$/);

  const [, settleFilter, settleUpdate, settleInSession] = entry(log, 'settleCharge');
  assert.deepEqual(settleFilter._id, oid(70));
  assert.ok(settleFilter.$or, 'the charge update re-checks that no choice was made');
  assert.equal(settleUpdate.$set.settlementOption, 'PAY_NOW');
  assert.equal(settleUpdate.$set.settlementStatus, 'PAID');
  assert.equal(settleUpdate.$set.paymentMethod, 'WALLET');
  assert.equal(settleUpdate.$set.transactionReference, walletRow.referenceId);
  assert.equal(settleUpdate.$set.receipt.kind, 'PAYMENT');
  assert.match(settleUpdate.$set.receipt.number, /^RCPT-/);
  assert.deepEqual(settleUpdate.$push.attempts.walletTransactionId, oid(90));
  assert.equal(settleUpdate.$push.attempts.status, 'SUCCEEDED');
  assert.equal(settleInSession, true);

  const [, paidFilter, paidUpdate, paidInSession] = entry(log, 'markPaid');
  assert.deepEqual(paidFilter, { _id: oid(50), status: 'APPROVED', isPaid: { $ne: true } });
  assert.equal(paidUpdate.$set.isPaid, true);
  assert.equal(paidUpdate.$set.paymentReference, walletRow.referenceId);
  assert.equal(paidUpdate.$set.hoursActivated, true, 'a successful payment activates the hours');
  assert.equal(paidInSession, true);

  assert.equal(res.body.walletBalance, 400);
  assert.equal(res.body.charge.settlementStatus, 'PAID');
  assert.equal(res.body.charge.paymentMethod, 'WALLET');
  assert.equal(res.body.charge.termName, 'Winter 2026');
  assert.equal(res.body.receiptId, settleUpdate.$set.receipt.number);
  assert.deepEqual(entry(log, 'endSession'), ['endSession']);
});

test('#91 - the first payment creates the charge inside the same transaction', async (t) => {
  const log = setup(t, { charge: null });
  await call();
  assert.equal(entry(log, 'createCharge')[1].totalAmount, 1600);
  assert.ok(log.indexOf(entry(log, 'createCharge')) < log.indexOf(entry(log, 'debit')));
});

test('#91 - a short balance refuses the payment; the charge and the request are not touched', async (t) => {
  const log = setup(t, { balance: 1500 });
  const res = await call();
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'INSUFFICIENT_BALANCE');
  assert.equal(res.body.balance, 1500);
  assert.equal(res.body.amount, 1600);
  assert.equal(entry(log, 'settleCharge'), undefined);
  assert.equal(entry(log, 'markPaid'), undefined);
});

test('#91 - a charge that was already paid or deferred cannot be paid again', async (t) => {
  for (const settlementStatus of ['PAID', 'DEFERRED_TO_NEXT_INSTALLMENT', 'REFUNDED']) {
    const log = setup(t, { charge: awaiting({ settlementStatus, settlementOption: settlementStatus === 'DEFERRED_TO_NEXT_INSTALLMENT' ? 'NEXT_INSTALLMENT' : 'PAY_NOW' }) });
    const res = await call();
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'CHOICE_ALREADY_MADE');
    assert.equal(entry(log, 'debit'), undefined);
    t.mock.reset();
  }
});

test('#91 - an open gateway checkout blocks a wallet payment', async (t) => {
  const log = setup(t, { charge: awaiting({ attempts: [{ method: 'GATEWAY', status: 'OPEN', startedAt: new Date() }] }) });
  const res = await call();
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'PAYMENT_IN_PROGRESS');
  assert.equal(entry(log, 'debit'), undefined);
});

test('#91 - when two payments race, the loser fails and its debit is rolled back with the transaction', async (t) => {
  setup(t, { chargeUpdate: () => null });
  const res = await call();
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'CHOICE_ALREADY_MADE');

  t.mock.reset();
  setup(t, { requestUpdate: { modifiedCount: 0 } });
  const second = await call();
  assert.equal(second.statusCode, 409);
  assert.equal(second.body.code, 'CHOICE_ALREADY_MADE');
});

test('#91 - another student\'s or an unapproved request is not found', async (t) => {
  const log = setup(t, { request: null });
  const res = await call();
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'EXTRA_HOURS_NOT_FOUND');
  assert.equal(entry(log, 'transaction'), undefined);
});

test('#91 - the body must be exactly { method: "WALLET" } and the id well formed', async (t) => {
  const log = setup(t);
  for (const body of [{}, { method: 'CASH' }, { method: 'WALLET', amount: 1 }, { method: 'GATEWAY' }]) {
    const res = await call({ body });
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  const malformed = await call({ params: { requestId: 'abc' } });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body.code, 'INVALID_ID');
  assert.equal(entry(log, 'readRequest'), undefined);
});

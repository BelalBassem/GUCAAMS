import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import Notification from '../models/notificationModel.js';
import { cancelFinancialRecord, refundFinancialRecord } from '../controllers/financialRecordController.js';

// Run with: node --import ./test/noDatabase.js --test test/req117_reversal.test.js
// #117 - the student is told once when staff refund a paid charge or cancel a deferred one (#102).
// Setup follows test/req102.test.js: the database is mocked.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const COORDINATOR = { _id: oid(9), role: 'coordinator', fullName: 'The Coordinator', email: 'coordinator@guc.edu.eg' };
const RECORD_ID = String(oid(50));
const NOW = new Date('2026-11-26T10:00:00Z');

const request = (overrides = {}) => ({
  _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 2, totalCost: 1600,
  isPaid: true, hoursActivated: false, courses: [], ...overrides,
  cancellation: { status: 'APPROVED', reason: 'Dropping the course', requestedAt: NOW, responseNote: 'Approved', decidedAt: NOW, ...overrides.cancellation },
});
const paid = (overrides = {}) => ({
  _id: oid(70), request: oid(50), student: oid(1), totalHours: 2, totalAmount: 1600,
  settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'WALLET', transactionReference: 'TXN-2026-0000BBBB',
  receipt: { number: 'RCPT-2026-0000AAAA', kind: 'PAYMENT', issuedAt: NOW }, settledAt: NOW, attempts: [], reversals: [], ...overrides,
});
const deferred = () => paid({
  settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', paymentMethod: null, transactionReference: null,
  deferredChargeReference: 'DEF-2026-0000DDDD', installment: { academicTerm: null, label: 'Spring 2027' },
  receipt: { number: 'RCPT-2026-0000EEEE', kind: 'DEFERRAL', issuedAt: NOW },
});

function query(value) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = () => chain;
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

// In-memory request, charge and wallet; `log` records the order of writes and notifications.
function setup(t, { req = request(), charge = paid(), concurrent = false, notifyFails = false } = {}) {
  const state = { request: req, charge, log: [], notifications: [] };
  const session = { async withTransaction(work) { const out = await work(); state.log.push('commit'); return out; }, async endSession() {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(state.request));
  t.mock.method(ExtraHoursRequest, 'updateOne', async () => ({ modifiedCount: 1 }));
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(state.charge));
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', async (filter, update) => {
    if (concurrent || state.charge.settlementStatus !== filter.settlementStatus) return null;
    state.charge = { ...state.charge, ...update.$set, reversals: [...state.charge.reversals, update.$push.reversals] };
    state.log.push('charge');
    return state.charge;
  });
  t.mock.method(Wallet, 'findOneAndUpdate', async (filter, update) => ({ _id: oid(60), userId: filter.userId, balance: 100 + update.$inc.balance }));
  t.mock.method(WalletTransaction, 'create', async ([doc]) => [{ _id: oid(90), ...doc }]);
  t.mock.method(Notification, 'create', async (doc) => {
    state.log.push('notification');
    if (notifyFails) throw new Error('notification store down');
    state.notifications.push(doc);
    return doc;
  });
  t.mock.method(console, 'error', () => {});
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  return state;
}
async function call(handler) {
  const res = response();
  let nextError;
  await handler({ user: COORDINATOR, params: { recordId: RECORD_ID }, body: { note: 'Request cancelled' } }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

test('#117 - a refund tells the student once, after the refund commits', async (t) => {
  const state = setup(t);
  const res = await call(refundFinancialRecord);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.record.settlementStatus, 'REFUNDED');
  assert.deepEqual(state.notifications, [{
    recipient: oid(1), type: 'EXTRA_HOURS_REFUNDED', title: 'Payment refunded',
    message: 'Your payment of EGP 1600 was refunded to your wallet.', link: '/extra-hours',
  }]);
  assert.deepEqual(state.log, ['charge', 'commit', 'notification']);
});

test('#117 - cancelling a deferred charge tells the student once, after it commits', async (t) => {
  const state = setup(t, { charge: deferred() });
  const res = await call(cancelFinancialRecord);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.record.settlementStatus, 'CANCELLED');
  assert.deepEqual(state.notifications, [{
    recipient: oid(1), type: 'EXTRA_HOURS_DEFERRED_CANCELLED', title: 'Deferred charge cancelled',
    message: 'The EGP 1600 added to your next installment was cancelled.', link: '/extra-hours',
  }]);
  assert.deepEqual(state.log, ['charge', 'commit', 'notification']);
});

test('#117 - a repeated refund is refused and notifies nobody', async (t) => {
  const state = setup(t, { charge: paid({ settlementStatus: 'REFUNDED' }) });
  const res = await call(refundFinancialRecord);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ALREADY_REFUNDED');
  assert.deepEqual(state.notifications, []);
});

test('#117 - a repeated cancellation is refused and notifies nobody', async (t) => {
  const state = setup(t, { charge: paid({ settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'CANCELLED' }) });
  const res = await call(cancelFinancialRecord);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ALREADY_CANCELLED');
  assert.deepEqual(state.notifications, []);
});

test('#117 - a reversal without an approved cancellation notifies nobody', async (t) => {
  const state = setup(t, { req: request({ cancellation: { status: 'PENDING' } }) });
  const res = await call(refundFinancialRecord);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'CANCELLATION_NOT_APPROVED');
  assert.deepEqual(state.notifications, []);
});

test('#117 - the losing side of two refunds at the same moment notifies nobody', async (t) => {
  const state = setup(t, { concurrent: true });
  const res = await call(refundFinancialRecord);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ALREADY_REFUNDED');
  assert.deepEqual(state.notifications, []);
});

test('#117 - a failed notification never undoes the refund', async (t) => {
  const state = setup(t, { notifyFails: true });
  const res = await call(refundFinancialRecord);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.record.settlementStatus, 'REFUNDED');
  assert.equal(state.charge.settlementStatus, 'REFUNDED');
  assert.deepEqual(state.log, ['charge', 'commit', 'notification']);
});

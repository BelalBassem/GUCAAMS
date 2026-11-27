import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import Notification from '../models/notificationModel.js';
import { returnFromGateway } from '../controllers/extraHoursPaymentController.js';

// Run with: node --import ./test/noDatabase.js --test test/req117_gateway.test.js
// #117 - a student who pays by card (Paymob, #91) is told once, when the return check confirms the payment.
// Setup follows test/req91_return.test.js: Paymob and the database are mocked.

const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student', fullName: 'Test Student', email: 'student@student.guc.edu.eg' };
const REQUEST_ID = String(oid(50));
const REF = 'TXN-2026-0000AAAA';
const RECEIPT = 'RCPT-2026-0000BBBB';
const NOW = new Date('2026-11-13T20:05:00Z');

function query(value) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = () => chain;
  return chain;
}
const approved = () => ({
  _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 2, totalCost: 1600, isPaid: false,
  courses: [], decidedAt: new Date('2026-11-12T10:00:00Z'),
});
const attempt = (overrides = {}) => ({ method: 'GATEWAY', status: 'OPEN', reference: REF, gatewaySessionId: 'pi_test_abc', gatewayOrderId: '653759654', startedAt: new Date('2026-11-13T20:00:00Z'), ...overrides });
const openCharge = (overrides = {}) => ({
  _id: oid(70), request: oid(50), totalHours: 2, totalAmount: 1600, settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null,
  attempts: [attempt()], ...overrides,
});
const paymobTx = (overrides = {}) => ({
  id: 573456443, success: true, pending: false, amount_cents: 160000, currency: 'EGP', is_voided: false, is_refunded: false,
  is_void: false, is_refund: false, order: { id: 653759654, merchant_order_id: REF }, data: { message: 'Approved' }, ...overrides,
});

function setup(t, { charge = openCharge(), tx = paymobTx(), notifyFails = false, now = NOW } = {}) {
  const savedKey = process.env.PAYMOB_API_KEY;
  process.env.PAYMOB_API_KEY = 'api_test_key';
  t.after(() => { if (savedKey === undefined) delete process.env.PAYMOB_API_KEY; else process.env.PAYMOB_API_KEY = savedKey; });
  t.mock.timers.enable({ apis: ['Date'], now });
  const log = [];
  const session = { async withTransaction(work) { const out = await work(); log.push('committed'); return out; }, async endSession() {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(approved()));
  t.mock.method(ExtraHoursRequest, 'updateOne', async () => ({ modifiedCount: 1 }));
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(charge));
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', async (filter, update) => {
    const set = Object.fromEntries(Object.entries(update.$set).filter(([key]) => !key.startsWith('attempts')));
    return { ...charge, ...set, receipt: { ...set.receipt, number: RECEIPT } };
  });
  t.mock.method(ExtraHoursCharge, 'updateOne', async () => ({ modifiedCount: 1 }));
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/api/auth/tokens')) return { ok: true, status: 201, json: async () => ({ token: 'auth-token' }) };
    if (!tx) return { ok: false, status: 404, json: async () => ({ detail: 'Not found.' }) };
    return { ok: true, status: 200, json: async () => tx };
  });
  t.mock.method(Notification, 'create', async (doc) => {
    if (notifyFails) throw new Error('write failed');
    log.push(doc);
    return doc;
  });
  t.mock.method(console, 'error', () => {});
  return log;
}
async function call() {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  let failure;
  await returnFromGateway({ user: STUDENT, params: { requestId: REQUEST_ID }, body: {} }, res, (error) => { failure = error; });
  if (failure) throw failure;
  return res;
}
const notifications = (log) => log.filter((row) => typeof row === 'object');

test('a confirmed card payment notifies the student once, after it is committed, with amount and receipt', async (t) => {
  const log = setup(t);
  const res = await call();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(notifications(log), [{ recipient: STUDENT._id, type: 'EXTRA_HOURS_PAID', title: 'Payment received',
    message: `We received your payment of EGP 1600 for 2 extra credit hours. Receipt: ${RECEIPT}.`, link: '/extra-hours' }]);
  assert.equal(log[0], 'committed');
  assert.equal(res.body.newlyPaid, undefined, 'the internal flag is not part of the response');
});

test('coming back to the return page after the payment was recorded sends nothing again', async (t) => {
  const log = setup(t, { charge: openCharge({ settlementStatus: 'PAID', settlementOption: 'PAY_NOW', transactionReference: REF,
    receipt: { number: RECEIPT, kind: 'PAYMENT' }, attempts: [attempt({ status: 'SUCCEEDED' })] }) });
  const res = await call();
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.receiptId, RECEIPT);
  assert.deepEqual(notifications(log), []);
});

test('a declined card payment notifies the student once, after it is committed', async (t) => {
  const log = setup(t, { tx: paymobTx({ success: false, data: { message: 'Declined' } }) });
  const res = await call();
  assert.equal(res.statusCode, 402);
  assert.equal(res.body.code, 'PAYMENT_FAILED');
  assert.deepEqual(notifications(log), [{ recipient: STUDENT._id, type: 'EXTRA_HOURS_PAYMENT_DECLINED', title: 'Payment declined',
    message: 'Your card payment of EGP 1600 for 2 extra credit hours was declined. You can try again or choose another option.', link: '/extra-hours' }]);
  assert.equal(log[0], 'committed');
  assert.equal(res.body.newlyDeclined, undefined, 'the internal flag is not part of the response');
});

test('coming back to the return page after the decline was recorded sends nothing again', async (t) => {
  const log = setup(t, { tx: null, charge: openCharge({ settlementStatus: 'FAILED', settlementOption: 'PAY_NOW', attempts: [attempt({ status: 'FAILED' })] }) });
  assert.equal((await call()).statusCode, 402);
  assert.deepEqual(notifications(log), []);
});

test('a checkout that expired without a payment (cancelled) sends nothing', async (t) => {
  const log = setup(t, { tx: null, now: new Date('2026-11-13T20:31:00Z') });
  const res = await call();
  assert.equal(res.statusCode, 402);
  assert.equal(res.body.code, 'PAYMENT_CANCELLED');
  assert.deepEqual(notifications(log), []);
});

test('a card payment for a charge already settled another way (duplicate, kept for a refund) sends nothing', async (t) => {
  const log = setup(t, { charge: openCharge({ settlementStatus: 'PAID', settlementOption: 'PAY_NOW', paymentMethod: 'WALLET', transactionReference: 'TXN-OTHER' }) });
  assert.equal((await call()).statusCode, 409);
  assert.deepEqual(notifications(log), []);
});

test('a failed notification never undoes the payment', async (t) => {
  setup(t, { notifyFails: true });
  const res = await call();
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.charge.settlementStatus, 'PAID');
  assert.equal(console.error.mock.callCount(), 1);
});

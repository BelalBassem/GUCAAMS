import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import { gatewayOutcome } from '../controllers/extraHoursPaymentService.js';
import { returnFromGateway } from '../controllers/extraHoursPaymentController.js';
import router from '../routes/extraHoursPaymentRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req91_return.test.js
// #91 the student is back from the Paymob test checkout. The result is read from Paymob
// on the server; only a completed payment of the exact amount settles the charge.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student', fullName: 'Test Student', email: 'student@student.guc.edu.eg' };
const REQUEST_ID = String(oid(50));
const REF = 'TXN-2026-0000AAAA';
const STARTED = new Date('2026-11-13T20:00:00Z');
const SOON = new Date('2026-11-13T20:05:00Z');
const LATE = new Date('2026-11-13T20:31:00Z');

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
  await returnFromGateway({ user: STUDENT, params: { requestId: REQUEST_ID }, body: {}, ...req }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const approved = () => ({
  _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 2, totalCost: 1600, isPaid: false,
  courses: [], decidedAt: new Date('2026-11-12T10:00:00Z'),
});
const gatewayAttempt = (overrides = {}) => ({ method: 'GATEWAY', status: 'OPEN', reference: REF, gatewaySessionId: 'pi_test_abc', gatewayOrderId: '653759654', startedAt: STARTED, ...overrides });
const openCharge = (overrides = {}) => ({
  _id: oid(70), request: oid(50), totalHours: 2, totalAmount: 1600, settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null,
  attempts: [gatewayAttempt()], ...overrides,
});
// A Paymob transaction as the sandbox returned it on 13 Nov 2026 (fields we read).
const paymobTx = (overrides = {}) => ({
  id: 573456443, success: true, pending: false, amount_cents: 160000, currency: 'EGP', is_voided: false, is_refunded: false,
  is_void: false, is_refund: false, order: { id: 653759654, merchant_order_id: REF }, data: { message: 'Approved' }, ...overrides,
});

function setup(t, { charge = openCharge(), tx = paymobTx(), byId = tx, paymobStatus = 200, now = SOON } = {}) {
  const savedKey = process.env.PAYMOB_API_KEY;
  process.env.PAYMOB_API_KEY = 'api_test_key';
  t.after(() => { if (savedKey === undefined) delete process.env.PAYMOB_API_KEY; else process.env.PAYMOB_API_KEY = savedKey; });
  t.mock.timers.enable({ apis: ['Date'], now });
  const log = [];
  const session = { async withTransaction(work) { log.push(['transaction']); return work(); }, async endSession() { log.push(['endSession']); } };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(approved()));
  t.mock.method(ExtraHoursRequest, 'updateOne', async (filter, update) => { log.push(['markPaid', filter, update]); return { modifiedCount: 1 }; });
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(charge));
  t.mock.method(Wallet, 'findOneAndUpdate', async () => { log.push(['wallet']); return null; });
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', async (filter, update, options) => {
    log.push(['chargeUpdate', filter, update, options]);
    return { ...charge, ...Object.fromEntries(Object.entries(update.$set).filter(([key]) => !key.startsWith('attempts'))) };
  });
  t.mock.method(ExtraHoursCharge, 'updateOne', async (filter, update, options) => { log.push(['attemptUpdate', filter, update, options]); return { modifiedCount: 1 }; });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    log.push(['paymob', url, init]);
    if (url.endsWith('/api/auth/tokens')) return { ok: true, status: 201, json: async () => ({ token: 'auth-token' }) };
    const body = url.includes('/transaction_inquiry') ? tx : byId;
    if (paymobStatus >= 500) return { ok: false, status: paymobStatus, json: async () => ({}) };
    if (!body) return { ok: false, status: 404, json: async () => ({ detail: 'Not found.' }) };
    return { ok: true, status: 200, json: async () => body };
  });
  return log;
}
const entry = (log, name) => log.find(([step]) => step === name);
const paymobCalls = (log) => log.filter(([step, url]) => step === 'paymob' && !url.endsWith('/api/auth/tokens'));

test('#91 return - the gateway-return route is for signed-in advising students', () => {
  const layer = router.stack.find((row) => row.route.path === '/requests/:requestId/gateway-return');
  assert.deepEqual(Object.keys(layer.route.methods), ['post']);
  assert.equal(layer.route.stack.length, 3);
});

test('#91 return - only a finished, successful payment of the exact amount in EGP counts as paid', () => {
  const tx = { success: true, pending: false, voided: false, refunded: false, currency: 'EGP', amountCents: 160000 };
  assert.equal(gatewayOutcome(null, 1600), 'NONE');
  assert.equal(gatewayOutcome(tx, 1600), 'PAID');
  assert.equal(gatewayOutcome({ ...tx, pending: true }, 1600), 'PENDING');
  assert.equal(gatewayOutcome({ ...tx, success: false }, 1600), 'FAILED');
  assert.equal(gatewayOutcome({ ...tx, voided: true }, 1600), 'FAILED');
  assert.equal(gatewayOutcome({ ...tx, refunded: true }, 1600), 'FAILED');
  assert.equal(gatewayOutcome({ ...tx, amountCents: 100 }, 1600), 'FAILED');
  assert.equal(gatewayOutcome({ ...tx, currency: 'USD' }, 1600), 'FAILED');
});

test('#91 return - a successful payment settles the charge, the request and the receipt in one transaction', async (t) => {
  const log = setup(t);
  const res = await call();

  assert.equal(res.statusCode, 200);
  const [, inquiryUrl, inquiryInit] = paymobCalls(log)[0];
  assert.equal(inquiryUrl, 'https://accept.paymob.com/api/ecommerce/orders/transaction_inquiry');
  assert.deepEqual(JSON.parse(inquiryInit.body), { merchant_order_id: REF });
  assert.equal(inquiryInit.headers.Authorization, 'Bearer auth-token');
  assert.ok(log.indexOf(paymobCalls(log)[0]) < log.indexOf(entry(log, 'transaction')), 'Paymob is asked before the term lock is taken');

  const [, filter, update, options] = entry(log, 'chargeUpdate');
  assert.ok(filter.$or, 'the update re-checks that no option is final');
  assert.equal(filter['attempts.reference'], REF);
  assert.equal(update.$set.settlementStatus, 'PAID');
  assert.equal(update.$set.settlementOption, 'PAY_NOW');
  assert.equal(update.$set.paymentMethod, 'GATEWAY');
  assert.equal(update.$set.transactionReference, REF);
  assert.equal(update.$set.receipt.kind, 'PAYMENT');
  assert.equal(update.$set['attempts.$[paid].status'], 'SUCCEEDED');
  assert.equal(update.$set['attempts.$[paid].gatewayTransactionId'], '573456443');
  assert.equal(update.$set['attempts.$[other].status'], 'CANCELLED');
  assert.deepEqual(options.arrayFilters, [{ 'paid.reference': REF }, { 'other.status': 'OPEN', 'other.reference': { $ne: REF } }]);

  const [, paidFilter, paidUpdate] = entry(log, 'markPaid');
  assert.deepEqual(paidFilter, { _id: oid(50), status: 'APPROVED', isPaid: { $ne: true } });
  assert.equal(paidUpdate.$set.paymentReference, REF);
  assert.equal(paidUpdate.$set.hoursActivated, true);
  assert.equal(entry(log, 'wallet'), undefined);

  assert.equal(res.body.charge.settlementStatus, 'PAID');
  assert.equal(res.body.receiptId, update.$set.receipt.number);
});

test('#91 return - a transaction id from the return address is looked up and must carry our reference', async (t) => {
  const log = setup(t);
  assert.equal((await call({ body: { transactionId: '573456443' } })).statusCode, 200);
  assert.equal(paymobCalls(log)[0][1], 'https://accept.paymob.com/api/acceptance/transactions/573456443');
  t.mock.reset();

  const otherLog = setup(t, { byId: paymobTx({ order: { id: 1, merchant_order_id: 'TXN-2026-SOMEONE1' } }) });
  const foreign = await call({ body: { transactionId: '999' } });
  assert.equal(foreign.statusCode, 400);
  assert.equal(foreign.body.code, 'TRANSACTION_MISMATCH');
  assert.equal(entry(otherLog, 'chargeUpdate'), undefined);
  t.mock.reset();

  setup(t, { byId: null });
  assert.equal((await call({ body: { transactionId: '1' } })).body.code, 'TRANSACTION_MISMATCH');
});

test('#91 return - a declined payment marks the charge Failed and returns 402; it can be retried', async (t) => {
  const log = setup(t, { tx: paymobTx({ success: false, data: { message: 'Do not honour' } }) });
  const res = await call();
  assert.equal(res.statusCode, 402);
  assert.equal(res.body.code, 'PAYMENT_FAILED');
  const [, filter, update] = entry(log, 'chargeUpdate');
  assert.deepEqual(filter.attempts, { $elemMatch: { reference: REF, status: 'OPEN' } });
  assert.equal(update.$set.settlementStatus, 'FAILED');
  assert.equal(update.$set['attempts.$.status'], 'FAILED');
  assert.equal(update.$set['attempts.$.failureReason'], 'Declined by the gateway: Do not honour');
  assert.equal(entry(log, 'markPaid'), undefined);
  assert.equal(res.body.charge.settlementStatus, 'FAILED');
});

test('#91 return - a successful payment of the wrong amount is not accepted', async (t) => {
  const log = setup(t, { tx: paymobTx({ amount_cents: 100 }) });
  const res = await call();
  assert.equal(res.statusCode, 402);
  assert.equal(entry(log, 'chargeUpdate')[2].$set['attempts.$.failureReason'], 'The paid amount or currency did not match the charge.');
  assert.equal(entry(log, 'markPaid'), undefined);
});

test('#91 return - a pending payment or one not made yet changes nothing while the checkout is open', async (t) => {
  for (const tx of [paymobTx({ pending: true }), null]) {
    const log = setup(t, { tx });
    const res = await call();
    assert.equal(res.statusCode, 202);
    assert.equal(res.body.status, 'PENDING');
    assert.deepEqual(res.body.expiresAt, new Date(STARTED.getTime() + 30 * 60 * 1000));
    assert.equal(entry(log, 'chargeUpdate'), undefined);
    t.mock.reset();
  }
});

test('#91 return - a checkout that expired unpaid is Cancelled and can be retried', async (t) => {
  const log = setup(t, { tx: null, now: LATE });
  const res = await call();
  assert.equal(res.statusCode, 402);
  assert.equal(res.body.code, 'PAYMENT_CANCELLED');
  const [, , update] = entry(log, 'chargeUpdate');
  assert.equal(update.$set.settlementStatus, 'CANCELLED');
  assert.equal(update.$set.settlementOption, 'PAY_NOW', 'a cancelled gateway payment stays retryable (#93)');
  assert.equal(update.$set['attempts.$.status'], 'CANCELLED');
});

test('#91 return - checking again after success changes nothing', async (t) => {
  const paid = openCharge({
    settlementStatus: 'PAID', settlementOption: 'PAY_NOW', paymentMethod: 'GATEWAY', transactionReference: REF,
    receipt: { number: 'RCPT-2026-0000BBBB', kind: 'PAYMENT', issuedAt: SOON }, attempts: [gatewayAttempt({ status: 'SUCCEEDED' })],
  });
  for (const body of [{}, { transactionId: '573456443' }]) {
    const log = setup(t, { charge: paid });
    const res = await call({ body });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.receiptId, 'RCPT-2026-0000BBBB');
    assert.equal(entry(log, 'chargeUpdate'), undefined);
    assert.equal(entry(log, 'markPaid'), undefined);
    t.mock.reset();
  }
});

test('#91 return - a success that arrives after the attempt was marked Failed still settles the charge', async (t) => {
  const failed = openCharge({ settlementStatus: 'FAILED', settlementOption: 'PAY_NOW', paymentMethod: 'GATEWAY', attempts: [gatewayAttempt({ status: 'FAILED' })] });
  const log = setup(t, { charge: failed });
  const res = await call({ body: { transactionId: '573456443' } });
  assert.equal(res.statusCode, 200);
  assert.equal(entry(log, 'chargeUpdate')[2].$set.settlementStatus, 'PAID');
  assert.ok(entry(log, 'markPaid'));
});

test('#91 return - a gateway payment after the charge was settled another way is recorded for a refund', async (t) => {
  const walletPaid = openCharge({
    settlementStatus: 'PAID', settlementOption: 'PAY_NOW', paymentMethod: 'WALLET', transactionReference: 'TXN-2026-0000WWWW',
    attempts: [gatewayAttempt({ status: 'CANCELLED' }), { method: 'WALLET', status: 'SUCCEEDED', startedAt: SOON }],
  });
  const log = setup(t, { charge: walletPaid });
  const res = await call({ body: { transactionId: '573456443' } });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'DUPLICATE_PAYMENT');
  assert.equal(res.body.charge.paymentMethod, 'WALLET', 'the settled charge is not changed');
  const [, , update, options] = entry(log, 'attemptUpdate');
  assert.equal(update.$set['attempts.$[paid].status'], 'SUCCEEDED');
  assert.match(update.$set['attempts.$[paid].failureReason'], /refunded/);
  assert.deepEqual(options.arrayFilters, [{ 'paid.reference': REF }]);
  assert.equal(entry(log, 'chargeUpdate'), undefined);
  assert.equal(entry(log, 'markPaid'), undefined);
});

test('#91 return - no gateway payment, someone else\'s request, a Paymob outage and bad bodies', async (t) => {
  let log = setup(t, { charge: openCharge({ attempts: [] }) });
  const none = await call();
  assert.equal(none.statusCode, 409);
  assert.equal(none.body.code, 'NO_GATEWAY_PAYMENT');
  t.mock.reset();

  log = setup(t);
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(null));
  assert.equal((await call()).statusCode, 404);
  assert.equal(paymobCalls(log).length, 0);
  t.mock.reset();

  log = setup(t, { paymobStatus: 500 });
  const outage = await call();
  assert.equal(outage.statusCode, 502);
  assert.equal(outage.body.code, 'GATEWAY_UNAVAILABLE');
  assert.equal(entry(log, 'transaction'), undefined);
  t.mock.reset();

  log = setup(t);
  for (const body of [{ transactionId: 'abc' }, { transactionId: '1', success: true }, { sessionId: 'x' }]) {
    const res = await call({ body });
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal((await call({ params: { requestId: 'abc' } })).body.code, 'INVALID_ID');
  assert.equal(paymobCalls(log).length, 0);
});

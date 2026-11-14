import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import { getMyHistory } from '../controllers/extraHoursPaymentController.js';
import router from '../routes/extraHoursPaymentRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req97.test.js
// #97 view my extra-hours payment and deferred-charge history, including each record's
// settlement option and status.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student' };
const AT = new Date('2026-11-13T20:06:00Z');

function query(value, calls = []) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function call() {
  const res = response();
  let nextError;
  await getMyHistory({ user: STUDENT, params: {}, query: {} }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const request = (n, term) => ({ _id: oid(n), student: oid(1), academicTerm: { _id: oid(5), name: term }, status: 'APPROVED', totalHours: 2, totalCost: 1600, courses: [] });
const paidAfterRetry = {
  _id: oid(70), request: oid(50), student: oid(1), totalHours: 2, totalAmount: 1600,
  settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'GATEWAY', transactionReference: 'TXN-2026-0000BBBB',
  receipt: { number: 'RCPT-2026-0000AAAA', kind: 'PAYMENT', issuedAt: AT }, settledAt: AT, createdAt: AT, updatedAt: AT,
  attempts: [
    { method: 'GATEWAY', status: 'FAILED', reference: 'TXN-2026-0000CCCC', gatewaySessionId: 'pi_test_1', gatewayOrderId: '1', gatewayTransactionId: '111', failureReason: 'Declined by the gateway: Do not honour', startedAt: AT, completedAt: AT },
    { method: 'GATEWAY', status: 'SUCCEEDED', reference: 'TXN-2026-0000BBBB', gatewaySessionId: 'pi_test_2', gatewayOrderId: '2', gatewayTransactionId: '573456443', failureReason: null, startedAt: AT, completedAt: AT },
  ],
  reversals: [],
};
const deferredThenCancelled = {
  _id: oid(71), request: oid(51), student: oid(1), totalHours: 1, totalAmount: 1000,
  settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'CANCELLED', paymentMethod: null, transactionReference: null,
  deferredChargeReference: 'DEF-2026-0000DDDD', installment: { academicTerm: null, label: 'Winter 2026' },
  receipt: { number: 'RCPT-2026-0000EEEE', kind: 'DEFERRAL', issuedAt: AT }, settledAt: AT, createdAt: AT, updatedAt: AT, attempts: [],
  reversals: [{ kind: 'CANCELLATION', amount: 1000, note: 'Request cancelled', by: { user: oid(9), fullName: 'Coordinator', email: 'coordinator@guc.edu.eg', role: 'coordinator' }, at: AT }],
};

function setup(t, { charges = [paidAfterRetry, deferredThenCancelled], requests = [request(50, 'Winter 2026'), request(51, 'Spring 2026')] } = {}) {
  const calls = [];
  t.mock.method(ExtraHoursCharge, 'find', (filter) => { calls.push(['charges', filter]); return query(charges, calls); });
  t.mock.method(ExtraHoursRequest, 'find', (filter) => { calls.push(['requests', filter]); return query(requests, calls); });
  return calls;
}

test('#97 - the history route is for signed-in advising students', () => {
  const layer = router.stack.find((row) => row.route.path === '/me/history');
  assert.deepEqual(Object.keys(layer.route.methods), ['get']);
  assert.equal(layer.route.stack.length, 3);
});

test('#97 - only the student\'s own charges with activity are read, most recent first', async (t) => {
  const calls = setup(t);
  await call();
  assert.deepEqual(calls.find(([name]) => name === 'charges')[1], {
    student: oid(1),
    $or: [{ settlementStatus: { $ne: 'AWAITING_PAYMENT_CHOICE' } }, { 'attempts.0': { $exists: true } }],
  });
  assert.deepEqual(calls.find(([name]) => name === 'sort'), ['sort', { updatedAt: -1, _id: -1 }]);
  assert.deepEqual(calls.find(([name]) => name === 'requests')[1], { _id: { $in: [oid(50), oid(51)] }, student: oid(1) });
});

test('#97 - each record shows its settlement option, status, references, attempts and reversals', async (t) => {
  setup(t);
  const { history } = (await call()).body;
  assert.equal(history.length, 2);

  const [paid, cancelled] = history;
  assert.deepEqual(paid, {
    id: String(oid(50)), requestId: String(oid(50)), chargeId: String(oid(70)), termName: 'Winter 2026', totalHours: 2, totalAmount: 1600,
    settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'GATEWAY', transactionReference: 'TXN-2026-0000BBBB',
    deferredChargeReference: null, installment: null, receiptId: 'RCPT-2026-0000AAAA', receiptKind: 'PAYMENT',
    settledAt: AT, createdAt: AT, updatedAt: AT,
    attempts: [
      { method: 'GATEWAY', status: 'FAILED', reference: 'TXN-2026-0000CCCC', gatewayTransactionId: '111', failureReason: 'Declined by the gateway: Do not honour', startedAt: AT, completedAt: AT },
      { method: 'GATEWAY', status: 'SUCCEEDED', reference: 'TXN-2026-0000BBBB', gatewayTransactionId: '573456443', failureReason: null, startedAt: AT, completedAt: AT },
    ],
    reversals: [],
  });

  assert.equal(cancelled.termName, 'Spring 2026');
  assert.equal(cancelled.settlementOption, 'NEXT_INSTALLMENT');
  assert.equal(cancelled.settlementStatus, 'CANCELLED');
  assert.equal(cancelled.deferredChargeReference, 'DEF-2026-0000DDDD');
  assert.equal(cancelled.installment, 'Winter 2026');
  assert.equal(cancelled.receiptKind, 'DEFERRAL');
  assert.deepEqual(cancelled.reversals, [{ kind: 'CANCELLATION', amount: 1000, note: 'Request cancelled', byRole: 'coordinator', at: AT }]);
});

test('#97 - Paymob session ids and staff contact details are not shown to the student', async (t) => {
  setup(t);
  const text = JSON.stringify((await call()).body);
  for (const hidden of ['pi_test_', 'gatewayOrderId', 'coordinator@guc.edu.eg', String(oid(9))]) assert.ok(!text.includes(hidden), hidden);
});

test('#97 - a student with no activity gets an empty history without a second query', async (t) => {
  const calls = setup(t, { charges: [] });
  assert.deepEqual((await call()).body, { history: [] });
  assert.equal(calls.some(([name]) => name === 'requests'), false);
});

test('#97 - a charge whose request is not the student\'s is never shown', async (t) => {
  setup(t, { requests: [request(50, 'Winter 2026')] });
  const { history } = (await call()).body;
  assert.deepEqual(history.map((row) => row.requestId), [String(oid(50))]);
});

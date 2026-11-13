import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import { getMyReceipt } from '../controllers/extraHoursPaymentController.js';
import router from '../routes/extraHoursPaymentRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req94.test.js
// #94 view a payment receipt or a deferred-payment confirmation.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student', fullName: 'Test Student', studentId: '61-8100', email: 'student@student.guc.edu.eg' };
const PAID_AT = new Date('2026-11-13T20:06:00Z');

function query(value, calls = []) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function call(receiptId) {
  const res = response();
  let nextError;
  await getMyReceipt({ user: STUDENT, params: { receiptId } }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const request = {
  _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 2, totalCost: 1600,
  courses: [{ courseId: oid(30), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 }],
};
const paidByGateway = {
  _id: oid(70), request: oid(50), student: oid(1), totalHours: 2, totalAmount: 1600,
  settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'GATEWAY', transactionReference: 'TXN-2026-0000BBBB',
  receipt: { number: 'RCPT-2026-0000AAAA', kind: 'PAYMENT', issuedAt: PAID_AT }, settledAt: PAID_AT,
  attempts: [
    { method: 'GATEWAY', status: 'FAILED', reference: 'TXN-2026-0000CCCC', gatewayTransactionId: '111', startedAt: PAID_AT },
    { method: 'GATEWAY', status: 'SUCCEEDED', reference: 'TXN-2026-0000BBBB', gatewayTransactionId: '573456443', startedAt: PAID_AT },
  ],
};
const deferred = {
  _id: oid(71), request: oid(50), student: oid(1), totalHours: 2, totalAmount: 1600,
  settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', paymentMethod: null, transactionReference: null,
  deferredChargeReference: 'DEF-2026-0000DDDD', installment: { academicTerm: null, label: 'Spring 2027' },
  receipt: { number: 'RCPT-2026-0000EEEE', kind: 'DEFERRAL', issuedAt: PAID_AT }, settledAt: PAID_AT, attempts: [],
};
function setup(t, charge, found = request) {
  const calls = [];
  t.mock.method(ExtraHoursCharge, 'findOne', (filter) => { calls.push(['charge', filter]); return query(charge); });
  t.mock.method(ExtraHoursRequest, 'findOne', (filter) => { calls.push(['request', filter]); return query(found, calls); });
  return calls;
}

test('#94 - the receipt route is for signed-in advising students', () => {
  const layer = router.stack.find((row) => row.route.path === '/receipts/:receiptId');
  assert.deepEqual(Object.keys(layer.route.methods), ['get']);
  assert.equal(layer.route.stack.length, 3);
});

test('#94 - a payment receipt shows the method, the references and the full quote', async (t) => {
  const calls = setup(t, paidByGateway);
  const res = await call('RCPT-2026-0000AAAA');

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls[0], ['charge', { 'receipt.number': 'RCPT-2026-0000AAAA', student: oid(1) }]);
  assert.deepEqual(calls.find(([name]) => name === 'request')[1], { _id: oid(50), student: oid(1) });
  assert.deepEqual(res.body.receipt, {
    id: 'RCPT-2026-0000AAAA', receiptNumber: 'RCPT-2026-0000AAAA', kind: 'PAYMENT', title: 'Payment receipt',
    issuedAt: PAID_AT, confirmedAt: PAID_AT, chargeId: String(oid(70)), requestId: String(oid(50)),
    student: { fullName: 'Test Student', studentId: '61-8100', email: 'student@student.guc.edu.eg' },
    termName: 'Winter 2026',
    courses: [{ courseId: String(oid(30)), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 }],
    totalHours: 2, totalAmount: 1600, currency: 'EGP', status: 'PAID', settlementOption: 'PAY_NOW',
    paymentMethod: 'GATEWAY', transactionReference: 'TXN-2026-0000BBBB', gatewayTransactionId: '573456443',
    deferredChargeReference: null, installment: null, amountDue: 0,
    statement: 'Paid in full: EGP 1600 by online payment.',
  });
});

test('#94 - a wallet receipt names the wallet and has no gateway transaction', async (t) => {
  setup(t, { ...paidByGateway, paymentMethod: 'WALLET', transactionReference: 'TXN-2026-0000WWWW', attempts: [{ method: 'WALLET', status: 'SUCCEEDED', startedAt: PAID_AT }] });
  const { receipt } = (await call('RCPT-2026-0000AAAA')).body;
  assert.equal(receipt.paymentMethod, 'WALLET');
  assert.equal(receipt.gatewayTransactionId, null);
  assert.equal(receipt.statement, 'Paid in full: EGP 1600 by wallet.');
});

test('#94 - a deferral confirmation shows the installment and the amount due and never says paid', async (t) => {
  setup(t, deferred);
  const { receipt } = (await call('RCPT-2026-0000EEEE')).body;
  assert.equal(receipt.kind, 'DEFERRAL');
  assert.equal(receipt.title, 'Deferred-payment confirmation');
  assert.equal(receipt.status, 'DEFERRED_TO_NEXT_INSTALLMENT');
  assert.equal(receipt.deferredChargeReference, 'DEF-2026-0000DDDD');
  assert.equal(receipt.installment, 'Spring 2027');
  assert.equal(receipt.amountDue, 1600);
  assert.equal(receipt.paymentMethod, null);
  assert.equal(receipt.transactionReference, null);
  assert.equal(receipt.statement, 'Not paid yet: EGP 1600 will be added to your Spring 2027 installment.');
  assert.doesNotMatch(JSON.stringify(receipt), /Paid in full/);
});

test('#94 - a receipt shows the charge\'s current status, e.g. after a refund', async (t) => {
  setup(t, { ...paidByGateway, settlementStatus: 'REFUNDED' });
  assert.equal((await call('RCPT-2026-0000AAAA')).body.receipt.status, 'REFUNDED');
});

test('#94 - another student\'s or an unknown receipt is not found; a malformed number is 400', async (t) => {
  setup(t, null);
  const missing = await call('RCPT-2026-0000FFFF');
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(missing.body, { error: 'Receipt not found', code: 'RECEIPT_NOT_FOUND' });
  t.mock.reset();

  setup(t, paidByGateway, null);
  assert.equal((await call('RCPT-2026-0000AAAA')).statusCode, 404, 'the request must also be the student\'s own');
  t.mock.reset();

  const calls = setup(t, paidByGateway);
  for (const bad of ['abc', 'rcpt-2026-0000aaaa', 'TXN-2026-0000AAAA', 'RCPT-2026-0000AAAA$']) {
    const res = await call(bad);
    assert.equal(res.statusCode, 400, bad);
    assert.equal(res.body.code, 'INVALID_ID');
  }
  assert.equal(calls.length, 0);
});

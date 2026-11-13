import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import { getMyCharge, getMyCharges } from '../controllers/extraHoursPaymentController.js';
import router from '../routes/extraHoursPaymentRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req88.test.js
// #88 an advising student views their Coordinator-approved extra-hours requests with
// courses, credit hours, price per hour, subtotals and total cost.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student' };

function query(value, calls = []) {
  const chain = { calls, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'sort', 'populate']) {
    chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  }
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function call(handler, req = {}) {
  const res = response();
  let nextError;
  await handler({ user: STUDENT, params: {}, query: {}, ...req }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const approved = (overrides = {}) => ({
  _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED',
  courses: [
    { courseId: oid(30), offeringId: oid(31), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 },
    { courseId: oid(32), offeringId: oid(33), code: 'MATH 401', name: 'Numerical Analysis', creditHours: 4, hours: 1, repeated: true, pricePerHour: 1000, subtotal: 1000 },
  ],
  totalHours: 3, totalCost: 2600, responseNote: 'Approved for graduation.', decidedAt: new Date('2026-11-12T10:00:00Z'),
  createdAt: new Date('2026-11-11T10:00:00Z'), isPaid: false, ...overrides,
});
const AWAITING = {
  settlementOption: null, settlementStatus: 'AWAITING_PAYMENT_CHOICE', paymentMethod: null, transactionReference: null,
  deferredChargeReference: null, installment: null, receiptId: null, settledAt: null,
};

test('#88 - routes are for signed-in advising students only', () => {
  const routes = router.stack.filter((layer) => layer.route.methods.get).map((layer) => ({ path: layer.route.path, methods: Object.keys(layer.route.methods), handlers: layer.route.stack.length }));
  assert.deepEqual(routes, [
    { path: '/me', methods: ['get'], handlers: 3 },
    { path: '/me/history', methods: ['get'], handlers: 3 },
    { path: '/requests/:requestId', methods: ['get'], handlers: 3 },
    { path: '/receipts/:receiptId', methods: ['get'], handlers: 3 },
    { path: '/receipts/:receiptId/pdf', methods: ['get'], handlers: 3 },
  ]);
});

test('#88 - the student sees only their own approved requests, newest first, with the full quote', async (t) => {
  const calls = [];
  t.mock.method(ExtraHoursRequest, 'find', (filter) => { calls.push(['find', filter]); return query([approved()], calls); });
  t.mock.method(Wallet, 'findOne', (filter) => { calls.push(['wallet', filter]); return query({ balance: 970 }); });
  t.mock.method(ExtraHoursCharge, 'find', (filter) => { calls.push(['charges', filter]); return query([]); });

  const res = await call(getMyCharges);

  assert.deepEqual(calls.find(([name]) => name === 'find')[1], { student: oid(1), status: 'APPROVED' });
  assert.deepEqual(calls.find(([name]) => name === 'sort'), ['sort', { decidedAt: -1, _id: -1 }]);
  assert.deepEqual(calls.find(([name]) => name === 'wallet')[1], { userId: oid(1) });
  assert.deepEqual(calls.find(([name]) => name === 'charges')[1], { request: { $in: [oid(50)] } });
  assert.equal(res.body.walletBalance, 970);
  assert.deepEqual(res.body.charges, [{
    id: String(oid(50)), requestId: String(oid(50)), chargeId: null, termName: 'Winter 2026',
    courses: [
      { courseId: String(oid(30)), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 },
      { courseId: String(oid(32)), code: 'MATH 401', name: 'Numerical Analysis', creditHours: 4, hours: 1, repeated: true, pricePerHour: 1000, subtotal: 1000 },
    ],
    totalHours: 3, totalAmount: 2600,
    approval: { note: 'Approved for graduation.', decidedAt: new Date('2026-11-12T10:00:00Z') },
    ...AWAITING, createdAt: new Date('2026-11-12T10:00:00Z'),
  }]);
});

test('#88 - an existing charge supplies the settlement; a missing wallet shows a balance of 0', async (t) => {
  t.mock.method(ExtraHoursRequest, 'find', () => query([approved()]));
  t.mock.method(Wallet, 'findOne', () => query(null));
  t.mock.method(ExtraHoursCharge, 'find', () => query([{
    _id: oid(70), request: oid(50), settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'WALLET',
    transactionReference: 'TXN-2026-0000AAAA', deferredChargeReference: null, installment: null,
    receipt: { number: 'RCPT-2026-0000BBBB', kind: 'PAYMENT', issuedAt: new Date('2026-11-13T09:00:00Z') },
    settledAt: new Date('2026-11-13T09:00:00Z'),
  }]));

  const { body } = await call(getMyCharges);
  assert.equal(body.walletBalance, 0);
  assert.equal(body.charges[0].chargeId, String(oid(70)));
  assert.equal(body.charges[0].settlementStatus, 'PAID');
  assert.equal(body.charges[0].transactionReference, 'TXN-2026-0000AAAA');
  assert.equal(body.charges[0].receiptId, 'RCPT-2026-0000BBBB');
});

test('#88 - viewing never creates a charge', async (t) => {
  t.mock.method(ExtraHoursRequest, 'find', () => query([approved()]));
  t.mock.method(Wallet, 'findOne', () => query(null));
  t.mock.method(ExtraHoursCharge, 'find', () => query([]));
  const create = t.mock.method(ExtraHoursCharge, 'create', async () => { throw new Error('must not be called'); });
  await call(getMyCharges);
  assert.equal(create.mock.callCount(), 0);
});

test('#88 - one request is read only when it is the student\'s own and approved', async (t) => {
  const filters = [];
  t.mock.method(ExtraHoursRequest, 'findOne', (filter) => { filters.push(filter); return query(approved()); });
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(null));

  const res = await call(getMyCharge, { params: { requestId: String(oid(50)) } });

  assert.deepEqual(filters[0], { _id: String(oid(50)), student: oid(1), status: 'APPROVED' });
  assert.equal(res.body.charge.id, String(oid(50)));
  assert.equal(res.body.charge.settlementStatus, 'AWAITING_PAYMENT_CHOICE');
});

test('#88 - another student\'s, pending or rejected request is not found; a malformed id is 400', async (t) => {
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(null));
  const missing = await call(getMyCharge, { params: { requestId: String(oid(99)) } });
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(missing.body, { error: 'Approved extra-hours request not found', code: 'EXTRA_HOURS_NOT_FOUND' });

  const malformed = await call(getMyCharge, { params: { requestId: 'abc' } });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body.code, 'INVALID_ID');
});

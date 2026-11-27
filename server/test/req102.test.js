import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import User from '../models/userModel.js';
import Notification from '../models/notificationModel.js';
import { cancelFinancialRecord, refundFinancialRecord } from '../controllers/financialRecordController.js';
import { cancelExtraHoursDeferredCharge, refundExtraHoursCharge } from '../controllers/extraHoursRequestController.js';
import router from '../routes/financialRecordRoutes.js';
import extraHoursRoutes from '../routes/extraHoursRequestRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req102.test.js
// #102 refund a paid extra-hours charge, or cancel an unpaid deferred charge, for a
// request whose cancellation the Coordinator approved (Mazen's cancellation flow).
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const COORDINATOR = { _id: oid(9), role: 'coordinator', fullName: 'The Coordinator', email: 'coordinator@guc.edu.eg' };
const ADVISOR = { _id: oid(10), role: 'advisor', fullName: 'Assigned Advisor', email: 'advisor@guc.edu.eg' };
const RECORD_ID = String(oid(50));
const NOW = new Date('2026-11-26T10:00:00Z');

const approvedCancellation = { status: 'APPROVED', reason: 'Dropping the course', requestedAt: new Date('2026-11-20T10:00:00Z'), responseNote: 'Approved', decidedAt: new Date('2026-11-21T10:00:00Z') };
const request = (overrides = {}) => ({
  _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 2, totalCost: 1600,
  isPaid: true, hoursActivated: false, cancellation: approvedCancellation, courses: [], ...overrides,
});
const paid = (overrides = {}) => ({
  _id: oid(70), request: oid(50), student: oid(1), totalHours: 2, totalAmount: 1600,
  settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'WALLET', transactionReference: 'TXN-2026-0000BBBB',
  receipt: { number: 'RCPT-2026-0000AAAA', kind: 'PAYMENT', issuedAt: NOW }, settledAt: NOW, attempts: [], reversals: [], ...overrides,
});
const deferred = (overrides = {}) => paid({
  settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', paymentMethod: null, transactionReference: null,
  deferredChargeReference: 'DEF-2026-0000DDDD', installment: { academicTerm: null, label: 'Spring 2027' },
  receipt: { number: 'RCPT-2026-0000EEEE', kind: 'DEFERRAL', issuedAt: NOW }, ...overrides,
});

function query(value) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = () => chain;
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

// An in-memory request, charge and wallet; the charge update applies the same
// compare-and-set on settlementStatus that MongoDB would.
function setup(t, { req = request(), charge = paid(), balance = 100, concurrent = false } = {}) {
  const state = { request: req, charge, balance, log: [] };
  const session = { id: 'session', async withTransaction(work) { state.log.push(['transaction']); return work(); }, async endSession() {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(state.request));
  t.mock.method(ExtraHoursRequest, 'updateOne', async (filter, update, options) => {
    state.log.push(['request', update, options.session === session]);
    return { modifiedCount: 1 };
  });
  t.mock.method(ExtraHoursCharge, 'findOne', (filter) => query(
    state.charge && (!filter.settlementStatus || state.charge.settlementStatus !== 'AWAITING_PAYMENT_CHOICE') ? state.charge : null,
  ));
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', async (filter, update, options) => {
    state.log.push(['charge', filter, update, options.session === session]);
    if (concurrent || state.charge.settlementStatus !== filter.settlementStatus) return null;
    state.charge = { ...state.charge, ...update.$set, reversals: [...state.charge.reversals, update.$push.reversals] };
    return state.charge;
  });
  t.mock.method(Wallet, 'findOneAndUpdate', async (filter, update, options) => {
    state.log.push(['wallet', filter, update, options.session === session]);
    state.balance += update.$inc.balance;
    return { _id: oid(60), userId: filter.userId, balance: state.balance };
  });
  t.mock.method(WalletTransaction, 'create', async ([doc]) => {
    state.log.push(['walletTransaction', doc]);
    return [{ _id: oid(90), ...doc }];
  });
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  return state;
}
async function call(handler, { body = { note: '  Request cancelled  ' }, recordId = RECORD_ID, user = COORDINATOR } = {}) {
  const res = response();
  let nextError;
  await handler({ user, params: { recordId, id: recordId }, body }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const steps = (state, name) => state.log.filter(([step]) => step === name);

test('#102 - refund and cancel are POST routes for signed-in Coordinators and Administrators', () => {
  const routes = router.stack.map((layer) => ({ path: layer.route.path, methods: Object.keys(layer.route.methods), handlers: layer.route.stack.length }));
  assert.deepEqual(routes.slice(2), [
    { path: '/:recordId/refund', methods: ['post'], handlers: 3 },
    { path: '/:recordId/cancel', methods: ['post'], handlers: 3 },
  ]);
  for (const layer of router.stack.slice(2)) {
    const roleCheck = layer.route.stack[1].handle;
    for (const [role, allowed] of [['coordinator', true], ['administrator', true], ['advisor', false], ['advising_student', false]]) {
      let passed = false;
      roleCheck({ user: { role } }, response(), () => { passed = true; });
      assert.equal(passed, allowed, `${layer.route.path} ${role}`);
    }
  }
});

test('Advisor reversal endpoints are restricted to the Advisor role', () => {
  for (const path of ['/:id/refund', '/:id/cancel-deferred-charge']) {
    const route = extraHoursRoutes.stack.find((layer) => layer.route.path === path).route;
    assert.equal(route.methods.post, true);
    assert.equal(route.stack.length, 3);
    for (const role of ['advisor', 'coordinator', 'administrator', 'advising_student']) {
      let passed = false;
      route.stack[1].handle({ user: { role } }, response(), () => { passed = true; });
      assert.equal(passed, role === 'advisor', `${path} ${role}`);
    }
  }
});

test('only the currently assigned Advisor can reverse an approved cancellation', async (t) => {
  for (const [handler, charge, expected, type, balance] of [
    [refundExtraHoursCharge, paid({ paymentMethod: 'GATEWAY' }), 'REFUNDED', 'EXTRA_HOURS_REFUNDED', 1600],
    [cancelExtraHoursDeferredCharge, deferred(), 'CANCELLED', 'EXTRA_HOURS_DEFERRED_CANCELLED', 0],
  ]) {
    await t.test(expected, async (t2) => {
      const state = setup(t2, { charge, balance: 0, req: request({ cancellation: { status: 'PENDING' } }) });
      const currentAdvisor = oid(11);
      const studentLock = t2.mock.method(User, 'findOneAndUpdate', (filter, update, options) => {
        assert.deepEqual(filter, { _id: state.request.student, role: 'advising_student', isActive: true, assignedAdvisor: filter.assignedAdvisor });
        assert.deepEqual(update, { $inc: { __v: 1 } });
        assert.equal(options.session.id, 'session');
        return query(currentAdvisor.equals(filter.assignedAdvisor) ? { _id: filter._id } : null);
      });
      const notify = t2.mock.method(Notification, 'create', async () => ({}));
      const assigned = { ...ADVISOR, _id: currentAdvisor };
      const waiting = await call(handler, { user: assigned });
      assert.equal(waiting.body.code, 'CANCELLATION_NOT_APPROVED');
      state.request.cancellation = approvedCancellation;
      const forbidden = await call(handler, { user: ADVISOR });
      assert.equal(forbidden.statusCode, 404);
      assert.equal(steps(state, 'charge').length, 0);
      assert.equal(state.balance, 0);
      const invalid = await call(handler, { user: assigned, body: { note: '  ' } });
      assert.equal(invalid.statusCode, 400);
      assert.equal(studentLock.mock.callCount(), 2);

      const result = await call(handler, { user: assigned });
      assert.deepEqual(result.body, { settlementStatus: expected });
      assert.equal(state.balance, balance);
      assert.equal(state.charge.reversals[0].by.role, 'advisor');
      assert.equal(state.charge.reversals[0].note, 'Request cancelled');
      assert.equal(notify.mock.calls[0].arguments[0].type, type);
      assert.equal((await call(handler, { user: assigned })).statusCode, 409);
      assert.equal(state.balance, balance);
      assert.equal(notify.mock.callCount(), 1);
    });
  }
});

test('#102 - a paid charge is refunded to the wallet once, with the reversal, in one transaction', async (t) => {
  const state = setup(t);
  const res = await call(refundFinancialRecord);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.record.settlementStatus, 'REFUNDED');
  assert.equal(res.body.record.cancellation.status, 'APPROVED');
  assert.deepEqual(res.body.record.reversals, [{
    id: null, kind: 'REFUND', amount: 1600, note: 'Request cancelled',
    by: { fullName: 'The Coordinator', email: 'coordinator@guc.edu.eg', role: 'coordinator' }, at: NOW, walletTransactionId: String(oid(90)),
  }]);

  assert.equal(state.balance, 1700);
  const [[, walletFilter, walletUpdate, walletInSession]] = steps(state, 'wallet');
  assert.deepEqual(walletFilter, { userId: oid(1) });
  assert.equal(walletUpdate.$inc.balance, 1600);
  assert.equal(walletInSession, true);
  const [[, transaction]] = steps(state, 'walletTransaction');
  assert.equal(transaction.type, 'credit');
  assert.equal(transaction.amount, 1600);
  assert.equal(transaction.balanceAfter, 1700);
  assert.equal(transaction.relatedType, 'EXTRA_HOURS_CHARGE');
  assert.deepEqual(transaction.relatedId, oid(70));
  assert.equal(transaction.description, 'Refund of extra-hours payment (TXN-2026-0000BBBB)');

  const [[, chargeFilter, chargeUpdate, chargeInSession]] = steps(state, 'charge');
  assert.deepEqual(chargeFilter, { _id: oid(70), settlementStatus: 'PAID' });
  assert.deepEqual(chargeUpdate.$push.reversals.by, { user: oid(9), fullName: 'The Coordinator', email: 'coordinator@guc.edu.eg', role: 'coordinator' });
  assert.equal(chargeInSession, true);
  // Only the activation flag changes on the request; isPaid stays as the record of the payment.
  assert.deepEqual(steps(state, 'request'), [['request', { $set: { hoursActivated: false } }, true]]);
  assert.equal(steps(state, 'transaction').length, 1);
});

test('#102 - a card (gateway) payment is refunded to the wallet as well', async (t) => {
  const state = setup(t, { charge: paid({ paymentMethod: 'GATEWAY' }) });
  assert.equal((await call(refundFinancialRecord)).body.record.settlementStatus, 'REFUNDED');
  assert.equal(state.balance, 1700);
});

test('#102 - refunding twice credits the wallet only once', async (t) => {
  const state = setup(t);
  await call(refundFinancialRecord);
  const again = await call(refundFinancialRecord);
  assert.equal(again.statusCode, 409);
  assert.equal(again.body.code, 'ALREADY_REFUNDED');
  assert.equal(state.balance, 1700);
  assert.equal(steps(state, 'wallet').length, 1);
  assert.equal(state.charge.reversals.length, 1);
});

test('#102 - a refund that loses a race is refused, so its wallet credit is rolled back with the transaction', async (t) => {
  setup(t, { concurrent: true });
  const res = await call(refundFinancialRecord);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'ALREADY_REFUNDED');
});

test('#102 - nothing is reversed until the Coordinator approves the cancellation', async (t) => {
  for (const cancellation of [null, { status: 'PENDING' }, { status: 'REJECTED' }]) {
    await t.test(String(cancellation?.status ?? 'none'), async (t2) => {
      const state = setup(t2, { req: request({ cancellation }) });
      for (const handler of [refundFinancialRecord, cancelFinancialRecord]) {
        const res = await call(handler);
        assert.equal(res.statusCode, 409);
        assert.equal(res.body.code, 'CANCELLATION_NOT_APPROVED');
      }
      assert.equal(steps(state, 'wallet').length, 0);
      assert.equal(steps(state, 'charge').length, 0);
      assert.equal(steps(state, 'request').length, 0);
    });
  }
});

test('#102 - an unpaid deferred charge is cancelled without touching the wallet', async (t) => {
  const state = setup(t, { charge: deferred() });
  const res = await call(cancelFinancialRecord);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.record.settlementStatus, 'CANCELLED');
  assert.equal(res.body.record.settlementOption, 'NEXT_INSTALLMENT');
  assert.equal(res.body.record.deferredChargeReference, 'DEF-2026-0000DDDD');
  assert.deepEqual(res.body.record.reversals.map(({ kind, amount, note, walletTransactionId }) => ({ kind, amount, note, walletTransactionId })),
    [{ kind: 'CANCELLATION', amount: 1600, note: 'Request cancelled', walletTransactionId: null }]);
  assert.equal(steps(state, 'wallet').length, 0);
  assert.equal(steps(state, 'walletTransaction').length, 0);
  assert.deepEqual(steps(state, 'charge')[0][1], { _id: oid(70), settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT' });
  assert.deepEqual(steps(state, 'request'), [['request', { $set: { hoursActivated: false } }, true]]);

  const again = await call(cancelFinancialRecord);
  assert.equal(again.statusCode, 409);
  assert.equal(again.body.code, 'ALREADY_CANCELLED');
  assert.equal(state.charge.reversals.length, 1);
});

test('#102 - a refund needs a paid charge and a cancel needs a deferred one', async (t) => {
  const cases = [
    [refundFinancialRecord, deferred(), 'NOT_REFUNDABLE'],
    [refundFinancialRecord, paid({ settlementStatus: 'FAILED' }), 'NOT_REFUNDABLE'],
    [refundFinancialRecord, deferred({ settlementStatus: 'CANCELLED' }), 'NOT_REFUNDABLE'],
    [cancelFinancialRecord, paid(), 'NOT_CANCELLABLE'],
    [cancelFinancialRecord, paid({ settlementStatus: 'REFUNDED' }), 'NOT_CANCELLABLE'],
    [cancelFinancialRecord, paid({ settlementStatus: 'CANCELLED' }), 'NOT_CANCELLABLE'],
  ];
  for (const [handler, charge, code] of cases) {
    await t.test(`${code} from ${charge.settlementStatus}`, async (t2) => {
      const state = setup(t2, { charge });
      const res = await call(handler);
      assert.equal(res.statusCode, 409);
      assert.equal(res.body.code, code);
      assert.equal(res.body.settlementStatus, charge.settlementStatus);
      assert.equal(steps(state, 'wallet').length, 0);
    });
  }
});

test('#102 - a note of 1-1000 characters is required and nothing else is accepted', async (t) => {
  const state = setup(t);
  for (const body of [null, {},{ note: '' }, { note: '   ' }, { note: 'x'.repeat(1001) }, { note: 'ok', amount: 5 }]) {
    const res = await call(refundFinancialRecord, { body });
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal((await call(refundFinancialRecord, { recordId: 'nope' })).body.code, 'INVALID_ID');
  assert.equal(steps(state, 'wallet').length, 0);
});

test('#102 - an unknown request or one with no payment choice has no record to reverse', async (t) => {
  for (const [name, options] of [['unknown', { req: null }], ['no charge', { charge: null }], ['awaiting choice', { charge: paid({ settlementStatus: 'AWAITING_PAYMENT_CHOICE' }) }]]) {
    await t.test(name, async (t2) => {
      setup(t2, options);
      const res = await call(refundFinancialRecord);
      assert.equal(res.statusCode, 404);
      assert.equal(res.body.code, 'RECORD_NOT_FOUND');
    });
  }
});

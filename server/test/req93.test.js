import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import { deferMyCharge, payMyCharge, returnFromGateway } from '../controllers/extraHoursPaymentController.js';

// Run with: node --import ./test/noDatabase.js --test test/req93.test.js
// #93 retry a failed or cancelled third-party gateway payment. The whole flow runs
// against one in-memory charge that applies the real compare-and-set filters and
// updates, so the rules are checked end to end: a failed or cancelled payment opens
// every option again (#90), every retry is a new Paymob payment with its own
// reference, earlier attempts stay in the history, two retries cannot both start,
// and a deferred charge that staff cancelled cannot be retried.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student', fullName: 'Test Student', email: 'student@student.guc.edu.eg' };
const REQUEST_ID = String(oid(50));
const RETURN_URL = 'http://localhost:5173/extra-hours/return';
const T0 = new Date('2026-11-13T20:00:00Z').getTime();
const MINUTE = 60 * 1000;

// ---- a tiny in-memory stand-in for the MongoDB operators the settlement uses ----
const isPlainObject = (value) => value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof mongoose.Types.ObjectId) && !Array.isArray(value);
const same = (a, b) => (a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : String(a ?? null) === String(b ?? null));
function matchValue(value, condition) {
  if (!isPlainObject(condition)) return same(value, condition);
  return Object.entries(condition).every(([op, arg]) => {
    if (op === '$ne') return !same(value, arg);
    if (op === '$in') return arg.some((item) => same(value, item));
    if (op === '$gt') return new Date(value).getTime() > new Date(arg).getTime();
    if (op === '$elemMatch') return Array.isArray(value) && value.some((item) => matches(item, arg));
    if (op === '$not') return !matchValue(value, arg);
    throw new Error(`Unsupported operator ${op}`);
  });
}
function matches(doc, filter) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some((branch) => matches(doc, branch));
    if (key.startsWith('attempts.')) return doc.attempts.some((item) => matchValue(item[key.slice('attempts.'.length)], condition));
    return matchValue(doc[key], condition);
  });
}
function applyUpdate(doc, filter, update, options = {}) {
  // Positional targets are chosen once, before any field changes, as MongoDB does.
  const positional = filter.attempts?.$elemMatch ? doc.attempts.find((item) => matches(item, filter.attempts.$elemMatch)) : null;
  const filtered = Object.fromEntries((options.arrayFilters ?? []).map((rule) => {
    const name = Object.keys(rule)[0].split('.')[0];
    const condition = Object.fromEntries(Object.entries(rule).map(([key, value]) => [key.slice(name.length + 1), value]));
    return [name, doc.attempts.filter((item) => matches(item, condition))];
  }));
  for (const [key, value] of Object.entries(update.$set ?? {})) {
    let match;
    if ((match = key.match(/^attempts\.\$\.(.+)$/))) positional[match[1]] = value;
    else if ((match = key.match(/^attempts\.\$\[(\w+)\]\.(.+)$/))) for (const item of filtered[match[1]]) item[match[2]] = value;
    else doc[key] = value;
  }
  if (update.$push?.attempts) {
    doc.attempts.push({ gatewaySessionId: null, gatewayOrderId: null, gatewayTransactionId: null, walletTransactionId: null, failureReason: null, completedAt: null, ...update.$push.attempts });
  }
}
const copy = (doc) => doc && { ...doc, attempts: doc.attempts.map((item) => ({ ...item })) };
function query(value) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = () => chain;
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function run(handler, body) {
  const res = response();
  let nextError;
  await handler({ user: STUDENT, params: { requestId: REQUEST_ID }, body }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const startGateway = () => run(payMyCharge, { method: 'GATEWAY', returnUrl: RETURN_URL });
const payFromWallet = () => run(payMyCharge, { method: 'WALLET' });
const checkReturn = (body = {}) => run(returnFromGateway, body);

// One student, one approved request, a wallet and a fake Paymob whose result per
// reference is set by the test (`paymob.results`).
function world(t, { charge = null, walletBalance = 5000 } = {}) {
  for (const [key, value] of Object.entries({ CLIENT_URL: 'http://localhost:5173', PAYMOB_SECRET_KEY: 'sk_test_x', PAYMOB_PUBLIC_KEY: 'pk_test_y', PAYMOB_INTEGRATION_ID: '1234567', PAYMOB_API_KEY: 'api_test' })) {
    const saved = process.env[key];
    process.env[key] = value;
    t.after(() => { if (saved === undefined) delete process.env[key]; else process.env[key] = saved; });
  }
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const state = {
    request: { _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 2, totalCost: 1600, isPaid: false, courses: [] },
    charge, walletBalance, intentions: [], results: {},
  };
  const session = { async withTransaction(work) { return work(); }, async endSession() {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(state.request));
  t.mock.method(ExtraHoursRequest, 'updateOne', async (filter, update) => {
    if (!matches(state.request, { status: filter.status, isPaid: filter.isPaid })) return { modifiedCount: 0 };
    Object.assign(state.request, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(copy(state.charge)));
  t.mock.method(ExtraHoursCharge, 'create', async (docs) => {
    state.charge = { _id: oid(70), ...docs[0], settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null, paymentMethod: null, transactionReference: null, receipt: null, attempts: [] };
    return [copy(state.charge)];
  });
  const writeCharge = async (filter, update, options) => {
    if (!state.charge || !matches(state.charge, filter)) return null;
    applyUpdate(state.charge, filter, update, options);
    return copy(state.charge);
  };
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', writeCharge);
  t.mock.method(ExtraHoursCharge, 'updateOne', async (filter, update, options) => ({ modifiedCount: (await writeCharge(filter, update, options)) ? 1 : 0 }));
  t.mock.method(Wallet, 'findOneAndUpdate', async (filter, update) => {
    if (state.walletBalance < filter.balance.$gte) return null;
    state.walletBalance += update.$inc.balance;
    return { _id: oid(80), userId: oid(1), balance: state.walletBalance };
  });
  t.mock.method(WalletTransaction, 'create', async (docs) => [{ _id: oid(90), ...docs[0] }]);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const ok = (body, status = 200) => ({ ok: true, status, json: async () => body });
    if (url.endsWith('/v1/intention/')) {
      const sent = JSON.parse(init.body);
      state.intentions.push(sent.special_reference);
      return ok({ id: `pi_test_${state.intentions.length}`, client_secret: `csk_${state.intentions.length}`, intention_order_id: 1000 + state.intentions.length }, 201);
    }
    if (url.endsWith('/api/auth/tokens')) return ok({ token: 'auth' }, 201);
    // Transaction ids are 500 + the index of the payment's reference.
    const byId = url.match(/\/api\/acceptance\/transactions\/(\d+)$/);
    const reference = byId ? state.intentions[Number(byId[1]) - 500] : JSON.parse(init.body).merchant_order_id;
    const result = state.results[reference];
    if (!result) return { ok: false, status: 404, json: async () => ({ detail: 'Not found.' }) };
    return ok({
      id: 500 + state.intentions.indexOf(reference), success: result === 'approved', pending: false, amount_cents: 160000, currency: 'EGP',
      is_voided: false, is_refunded: false, order: { id: 1, merchant_order_id: reference }, data: { message: result === 'approved' ? 'Approved' : 'Do not honour' },
    });
  });
  return state;
}
const lastReference = (state) => state.intentions.at(-1);

test('#93 - after a declined payment the student retries with a new Paymob payment and the history is kept', async (t) => {
  const state = world(t);

  assert.equal((await startGateway()).statusCode, 200);
  const first = lastReference(state);
  assert.equal((await startGateway()).body.code, 'PAYMENT_IN_PROGRESS', 'no second checkout while the first is open');

  state.results[first] = 'declined';
  const declined = await checkReturn();
  assert.equal(declined.statusCode, 402);
  assert.equal(declined.body.code, 'PAYMENT_FAILED');
  assert.equal(state.charge.settlementStatus, 'FAILED');

  t.mock.timers.setTime(T0 + 2 * MINUTE);
  const retry = await startGateway();
  assert.equal(retry.statusCode, 200, 'a failed gateway payment can be retried');
  const second = lastReference(state);
  assert.notEqual(second, first, 'every retry is a new Paymob payment with its own reference');
  assert.equal(state.intentions.length, 2);

  state.results[second] = 'approved';
  const paid = await checkReturn({ transactionId: String(500 + 1) });
  assert.equal(paid.statusCode, 200);
  assert.equal(state.charge.settlementStatus, 'PAID');
  assert.equal(state.charge.paymentMethod, 'GATEWAY');
  assert.equal(state.charge.transactionReference, second);
  assert.equal(state.request.isPaid, true);
  assert.equal(state.request.hoursActivated, true);
  assert.deepEqual(state.charge.attempts.map((row) => [row.reference, row.status]), [[first, 'FAILED'], [second, 'SUCCEEDED']]);
  assert.match(state.charge.attempts[0].failureReason, /Do not honour/);

  assert.equal((await startGateway()).body.code, 'CHOICE_ALREADY_MADE', 'nothing can be retried once paid');
  assert.equal((await payFromWallet()).body.code, 'CHOICE_ALREADY_MADE');
  assert.equal(state.walletBalance, 5000);
});

test('#93 - an abandoned checkout is cancelled after it expires and can then be retried', async (t) => {
  const state = world(t);
  await startGateway();
  const first = lastReference(state);

  t.mock.timers.setTime(T0 + 10 * MINUTE);
  assert.equal((await checkReturn()).statusCode, 202, 'still open: the student may still pay');

  t.mock.timers.setTime(T0 + 31 * MINUTE);
  const cancelled = await checkReturn();
  assert.equal(cancelled.statusCode, 402);
  assert.equal(cancelled.body.code, 'PAYMENT_CANCELLED');
  assert.equal(state.charge.settlementStatus, 'CANCELLED');

  assert.equal((await startGateway()).statusCode, 200, 'a cancelled gateway payment can be retried');
  assert.notEqual(lastReference(state), first);
});

test('#93 - an expired checkout the student never came back from does not block a retry, and is closed when the retry is paid', async (t) => {
  const state = world(t);
  await startGateway();
  const abandoned = lastReference(state);

  t.mock.timers.setTime(T0 + 31 * MINUTE);
  assert.equal((await startGateway()).statusCode, 200);
  const retry = lastReference(state);
  state.results[retry] = 'approved';
  assert.equal((await checkReturn()).statusCode, 200);
  assert.deepEqual(state.charge.attempts.map((row) => [row.reference, row.status]), [[abandoned, 'CANCELLED'], [retry, 'SUCCEEDED']]);
});

test('#93 - after a failed gateway payment the student may choose the wallet instead', async (t) => {
  const state = world(t);
  await startGateway();
  state.results[lastReference(state)] = 'declined';
  await checkReturn();

  const wallet = await payFromWallet();
  assert.equal(wallet.statusCode, 200);
  assert.equal(state.charge.settlementStatus, 'PAID');
  assert.equal(state.charge.paymentMethod, 'WALLET');
  assert.equal(state.walletBalance, 3400);
  assert.deepEqual(state.charge.attempts.map((row) => [row.method, row.status]), [['GATEWAY', 'FAILED'], ['WALLET', 'SUCCEEDED']]);
});

test('#93 - two retries at the same moment start only one Paymob payment', async (t) => {
  const state = world(t);
  await startGateway();
  state.results[lastReference(state)] = 'declined';
  await checkReturn();

  const results = await Promise.all([startGateway(), startGateway()]);
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 409]);
  assert.equal(state.intentions.length, 2, 'the first payment and one retry');
  assert.equal(state.charge.attempts.filter((row) => row.status === 'OPEN').length, 1);
});

test('#93 - a deferred charge that staff cancelled cannot be retried', async (t) => {
  const state = world(t, {
    charge: {
      _id: oid(70), request: oid(50), totalHours: 2, totalAmount: 1600, settlementStatus: 'CANCELLED', settlementOption: 'NEXT_INSTALLMENT',
      paymentMethod: null, transactionReference: null, receipt: null, attempts: [],
    },
  });
  const res = await startGateway();
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'CHARGE_CANCELLED');
  assert.equal(state.intentions.length, 0);
});

test('pending and approved request cancellations block every settlement choice before creating a charge', async (t) => {
  const state = world(t);
  for (const [status, code] of [['PENDING', 'CANCELLATION_PENDING'], ['APPROVED', 'REQUEST_CANCELLED']]) {
    state.request.cancellation = { status };
    for (const settle of [payFromWallet, startGateway, () => run(deferMyCharge, {})]) {
      const response = await settle();
      assert.equal(response.statusCode, 409);
      assert.equal(response.body.code, code);
    }
    assert.equal(state.charge, null);
    assert.equal(state.walletBalance, 5000);
    assert.equal(state.intentions.length, 0);
    assert.equal(state.request.isPaid, false);
  }
});

test('a rejected cancellation restores retry after a failed checkout', async (t) => {
  const state = world(t);
  await startGateway();
  state.results[lastReference(state)] = 'declined';
  assert.equal((await checkReturn()).body.code, 'PAYMENT_FAILED');
  state.request.cancellation = { status: 'PENDING' };
  assert.equal((await startGateway()).body.code, 'CANCELLATION_PENDING');
  assert.equal(state.charge.attempts.length, 1);
  state.request.cancellation.status = 'REJECTED';
  assert.equal((await startGateway()).statusCode, 200);
  assert.equal(state.charge.attempts.length, 2);
});

test('a late verified card payment is saved once for review without settling or activating hours', async (t) => {
  const state = world(t);
  await startGateway();
  t.mock.timers.setTime(T0 + 31 * MINUTE);
  assert.equal((await checkReturn()).body.code, 'PAYMENT_CANCELLED');
  const reference = lastReference(state);
  state.request.cancellation = { status: 'PENDING' };

  // A status check on an unpaid attempt also respects the hold.
  assert.equal((await checkReturn()).body.code, 'CANCELLATION_PENDING');
  state.results[reference] = 'approved';
  const result = await checkReturn();
  assert.equal(result.statusCode, 409);
  assert.equal(result.body.code, 'PAYMENT_REVIEW_REQUIRED');
  assert.equal(result.body.charge.settlementBlock.code, 'PAYMENT_REVIEW_REQUIRED');
  assert.equal(state.charge.attempts.length, 1);
  assert.equal(state.charge.attempts[0].status, 'SUCCEEDED');
  assert.equal(state.charge.attempts[0].requiresFinancialReview, true);
  assert.equal(String(state.charge.attempts[0].gatewayTransactionId), '500');
  assert.equal(state.charge.settlementStatus, 'CANCELLED');
  assert.equal(state.charge.receipt, null);
  assert.equal(state.request.isPaid, false);
  assert.equal(state.request.hoursActivated, undefined);

  const writes = ExtraHoursCharge.findOneAndUpdate.mock.callCount();
  t.mock.timers.setTime(T0 + 32 * MINUTE);
  assert.equal((await checkReturn({ transactionId: '500' })).body.code, 'PAYMENT_REVIEW_REQUIRED');
  assert.equal(ExtraHoursCharge.findOneAndUpdate.mock.callCount(), writes);
  state.request.cancellation.status = 'REJECTED';
  assert.equal((await startGateway()).body.code, 'PAYMENT_REVIEW_REQUIRED');
  assert.equal((await payFromWallet()).body.code, 'PAYMENT_REVIEW_REQUIRED');
  assert.equal((await run(deferMyCharge, {})).body.code, 'PAYMENT_REVIEW_REQUIRED');
  assert.equal(state.walletBalance, 5000);
  assert.equal(state.intentions.length, 1);
});

test('an approved cancellation stays cancelled if Paymob captures the abandoned attempt', async (t) => {
  const state = world(t);
  await startGateway();
  t.mock.timers.setTime(T0 + 31 * MINUTE);
  state.request.cancellation = { status: 'APPROVED' };
  state.results[lastReference(state)] = 'approved';
  const result = await checkReturn({ transactionId: '500' });
  assert.equal(result.statusCode, 409);
  assert.equal(result.body.code, 'PAYMENT_REVIEW_REQUIRED');
  assert.equal(result.body.charge.settlementStatus, 'CANCELLED');
  assert.equal(state.request.isPaid, false);
  assert.equal(state.charge.receipt, null);
});

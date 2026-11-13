import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import AcademicTerm from '../models/termModel.js';
import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import { CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { nextInstallmentName } from '../controllers/extraHoursPaymentService.js';
import { deferMyCharge } from '../controllers/extraHoursPaymentController.js';
import router from '../routes/extraHoursPaymentRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req92.test.js
// #92 confirm that the approved extra-hours amount is added to the next university
// installment. No money moves, but the hours are activated at once.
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
  await deferMyCharge({ user: STUDENT, params: { requestId: REQUEST_ID }, body: undefined, ...req }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const approved = (overrides = {}) => ({
  _id: oid(50), student: oid(1), academicTerm: TERM, status: 'APPROVED', totalHours: 2, totalCost: 1600, isPaid: false,
  courses: [{ courseId: oid(30), offeringId: oid(31), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 }],
  decidedAt: new Date('2026-11-12T10:00:00Z'), ...overrides,
});
const awaiting = (overrides = {}) => ({ _id: oid(70), request: oid(50), totalHours: 2, totalAmount: 1600, settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null, attempts: [], ...overrides });

function setup(t, { request = approved(), charge = awaiting(), nextTerm = { _id: oid(6) }, chargeUpdate, requestUpdate } = {}) {
  const log = [];
  const session = { id: 'session', async withTransaction(work) { log.push(['transaction']); return work(); }, async endSession() { log.push(['endSession']); } };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async (filter) => { log.push(['lock', filter._id]); return { matchedCount: 1 }; });
  t.mock.method(ExtraHoursRequest, 'findOne', (filter) => { log.push(['readRequest', filter]); return query(request); });
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(charge));
  t.mock.method(ExtraHoursCharge, 'create', async (docs) => { log.push(['createCharge', docs[0]]); return [{ _id: oid(70), ...docs[0], settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null, attempts: [] }]; });
  t.mock.method(AcademicTerm, 'findOne', (filter) => { log.push(['nextTerm', filter]); return query(nextTerm); });
  t.mock.method(Wallet, 'findOneAndUpdate', async () => { log.push(['wallet']); return null; });
  t.mock.method(WalletTransaction, 'create', async () => { log.push(['wallet']); return []; });
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', async (filter, update, options) => {
    log.push(['settleCharge', filter, update, options.session === session]);
    return chargeUpdate ? chargeUpdate(filter, update) : { ...awaiting(), ...update.$set };
  });
  t.mock.method(ExtraHoursRequest, 'updateOne', async (filter, update, options) => {
    log.push(['activate', filter, update, options.session === session]);
    return requestUpdate ?? { modifiedCount: 1 };
  });
  return log;
}
const entry = (log, name) => log.find(([step]) => step === name);

test('#92 - the defer route is for signed-in advising students', () => {
  const defer = router.stack.find((layer) => layer.route.path === '/requests/:requestId/defer');
  assert.deepEqual(Object.keys(defer.route.methods), ['post']);
  assert.equal(defer.route.stack.length, 3);
});

test('#92 - the next installment is the next Winter or Spring', () => {
  assert.equal(nextInstallmentName('Winter 2026'), 'Spring 2027');
  assert.equal(nextInstallmentName('Spring 2027'), 'Winter 2027');
  for (const name of ['Summer Round 1 2027', 'Summer Round 2 2027', 'Spring Makeup 2027', 'Summer Makeup 2027']) {
    assert.equal(nextInstallmentName(name), 'Winter 2027', name);
  }
  assert.equal(nextInstallmentName('Autumn 2026'), null);
  assert.equal(nextInstallmentName(undefined), null);
});

test('#92 - deferring records the DEF reference, installment and confirmation and activates the hours without paying', async (t) => {
  const log = setup(t);
  const now = new Date('2026-11-13T09:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now });
  const res = await call();

  assert.equal(res.statusCode, 200);
  assert.deepEqual([...new Set(log.filter(([step]) => step === 'lock').map(([, id]) => id))], [CURRICULUM_LOCK_ID, String(oid(5))]);
  assert.deepEqual(entry(log, 'nextTerm')[1], { name: 'Spring 2027' });
  assert.equal(entry(log, 'wallet'), undefined, 'the wallet is never touched');

  const [, settleFilter, settleUpdate, settleInSession] = entry(log, 'settleCharge');
  assert.deepEqual(settleFilter._id, oid(70));
  assert.ok(settleFilter.$or, 'the charge update re-checks that no choice was made');
  assert.equal(settleUpdate.$set.settlementOption, 'NEXT_INSTALLMENT');
  assert.equal(settleUpdate.$set.settlementStatus, 'DEFERRED_TO_NEXT_INSTALLMENT');
  assert.equal(settleUpdate.$set.paymentMethod, null);
  assert.match(settleUpdate.$set.deferredChargeReference, /^DEF-2026-[0-9A-F]{8}$/);
  assert.deepEqual(settleUpdate.$set.installment, { academicTerm: oid(6), label: 'Spring 2027' });
  assert.equal(settleUpdate.$set.receipt.kind, 'DEFERRAL');
  assert.match(settleUpdate.$set.receipt.number, /^RCPT-/);
  assert.equal(settleUpdate.$set.transactionReference, undefined);
  assert.equal(settleUpdate.$push, undefined, 'no payment attempt is recorded');
  assert.equal(settleInSession, true);

  const [, activateFilter, activateUpdate, activateInSession] = entry(log, 'activate');
  assert.deepEqual(activateFilter, { _id: oid(50), status: 'APPROVED', isPaid: { $ne: true }, hoursActivated: { $ne: true } });
  assert.deepEqual(activateUpdate, { $set: { hoursActivated: true, hoursActivatedAt: now } }, 'isPaid stays false');
  assert.equal(activateInSession, true);

  assert.equal(res.body.charge.settlementStatus, 'DEFERRED_TO_NEXT_INSTALLMENT');
  assert.equal(res.body.charge.installment, 'Spring 2027');
  assert.equal(res.body.charge.deferredChargeReference, settleUpdate.$set.deferredChargeReference);
  assert.equal(res.body.receiptId, settleUpdate.$set.receipt.number);
  assert.deepEqual(entry(log, 'endSession'), ['endSession']);
});

test('#92 - when the next term is not in the system yet, only the label is kept', async (t) => {
  const log = setup(t, { nextTerm: null });
  const res = await call();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(entry(log, 'settleCharge')[2].$set.installment, { academicTerm: null, label: 'Spring 2027' });
  assert.equal(res.body.charge.installment, 'Spring 2027');
});

test('#92 - the first deferral creates the charge inside the same transaction', async (t) => {
  const log = setup(t, { charge: null });
  await call();
  assert.equal(entry(log, 'createCharge')[1].totalAmount, 1600);
  assert.ok(log.indexOf(entry(log, 'createCharge')) < log.indexOf(entry(log, 'settleCharge')));
});

test('#92 - a failed or cancelled gateway payment can still be deferred', async (t) => {
  for (const settlementStatus of ['FAILED', 'CANCELLED']) {
    const log = setup(t, { charge: awaiting({ settlementStatus, settlementOption: 'PAY_NOW', paymentMethod: 'GATEWAY', attempts: [{ method: 'GATEWAY', status: settlementStatus, startedAt: new Date() }] }) });
    const res = await call();
    assert.equal(res.statusCode, 200, settlementStatus);
    assert.equal(entry(log, 'settleCharge')[2].$set.paymentMethod, null);
    t.mock.reset();
  }
});

test('#92 - a paid, deferred, refunded or staff-cancelled charge cannot be deferred', async (t) => {
  const cases = [
    [{ settlementStatus: 'PAID', settlementOption: 'PAY_NOW' }, 'CHOICE_ALREADY_MADE'],
    [{ settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', settlementOption: 'NEXT_INSTALLMENT' }, 'CHOICE_ALREADY_MADE'],
    [{ settlementStatus: 'REFUNDED', settlementOption: 'PAY_NOW' }, 'CHOICE_ALREADY_MADE'],
    [{ settlementStatus: 'CANCELLED', settlementOption: 'NEXT_INSTALLMENT' }, 'CHARGE_CANCELLED'],
  ];
  for (const [state, code] of cases) {
    const log = setup(t, { charge: awaiting(state) });
    const res = await call();
    assert.equal(res.statusCode, 409, state.settlementStatus);
    assert.equal(res.body.code, code);
    assert.equal(entry(log, 'settleCharge'), undefined);
    assert.equal(entry(log, 'activate'), undefined);
    t.mock.reset();
  }
});

test('#92 - an open gateway checkout blocks the deferral', async (t) => {
  const log = setup(t, { charge: awaiting({ attempts: [{ method: 'GATEWAY', status: 'OPEN', startedAt: new Date() }] }) });
  const res = await call();
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'PAYMENT_IN_PROGRESS');
  assert.equal(entry(log, 'settleCharge'), undefined);
});

test('#92 - when a deferral races another choice, the loser fails and nothing of it is kept', async (t) => {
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

test('#92 - another student\'s or an unapproved request is not found', async (t) => {
  const log = setup(t, { request: null });
  const res = await call();
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'EXTRA_HOURS_NOT_FOUND');
  assert.equal(entry(log, 'transaction'), undefined);
});

test('#92 - the deferral takes no body and a well-formed id', async (t) => {
  const log = setup(t);
  assert.equal((await call({ body: {} })).statusCode, 200);
  const extra = await call({ body: { installment: 'Spring 2030' } });
  assert.equal(extra.statusCode, 400);
  assert.equal(extra.body.code, 'INVALID_REQUEST');
  const malformed = await call({ params: { requestId: 'abc' } });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body.code, 'INVALID_ID');
  assert.equal(log.filter(([step]) => step === 'readRequest').length, 2, 'only the valid call read the request');
});

test('#92 - the charge model accepts an installment without a term record', async () => {
  const charge = new ExtraHoursCharge({
    request: oid(50), student: oid(1), academicTerm: oid(5), totalHours: 2, totalAmount: 1600,
    settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT',
    deferredChargeReference: 'DEF-2026-0000AAAA', installment: { label: 'Spring 2027' },
    receipt: { number: 'RCPT-2026-0000BBBB', kind: 'DEFERRAL', issuedAt: new Date() }, settledAt: new Date(),
  });
  await charge.validate();
  assert.equal(charge.installment.academicTerm, null);
});

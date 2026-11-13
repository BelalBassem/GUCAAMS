import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import { createCheckout, PLACEHOLDER_PHONE } from '../config/paymentGateway.js';
import { checkReturnUrl } from '../controllers/extraHoursPaymentService.js';
import { payMyCharge } from '../controllers/extraHoursPaymentController.js';

// Run with: node --import ./test/noDatabase.js --test test/req91_gateway.test.js
// #91 pay the approved amount now through the Paymob test gateway. Starting a checkout
// reserves one OPEN attempt and returns where to send the browser; nothing is paid yet.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = { _id: oid(1), role: 'advising_student', fullName: 'Mariam Test Student', email: 'mariam.student@student.guc.edu.eg' };
const REQUEST_ID = String(oid(50));
const RETURN_URL = 'http://localhost:5173/extra-hours/return?requestId=50';
const ENV = {
  CLIENT_URL: 'http://localhost:5173', PAYMOB_SECRET_KEY: 'sk_test_x', PAYMOB_PUBLIC_KEY: 'pk_test_y', PAYMOB_INTEGRATION_ID: '1234567',
};

function useEnv(t, values = ENV) {
  const saved = Object.fromEntries(Object.keys(ENV).map((key) => [key, process.env[key]]));
  for (const key of Object.keys(ENV)) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}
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
  await payMyCharge({ user: STUDENT, params: { requestId: REQUEST_ID }, body: { method: 'GATEWAY', returnUrl: RETURN_URL }, ...req }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const approved = () => ({
  _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 2, totalCost: 1600, isPaid: false,
  courses: [{ courseId: oid(30), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 }],
  decidedAt: new Date('2026-11-12T10:00:00Z'),
});
const awaiting = (overrides = {}) => ({ _id: oid(70), request: oid(50), totalHours: 2, totalAmount: 1600, settlementStatus: 'AWAITING_PAYMENT_CHOICE', settlementOption: null, attempts: [], ...overrides });
const paymobOk = { id: 'pi_test_abc', client_secret: 'egy_csk_test_secret', intention_order_id: 653756812, status: 'intended' };

function setup(t, { charge = awaiting(), reserve, paymob = { status: 201, body: paymobOk }, fetchThrows = false } = {}) {
  useEnv(t);
  const log = [];
  const session = { async withTransaction(work) { log.push(['transaction']); return work(); }, async endSession() { log.push(['endSession']); } };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(ExtraHoursRequest, 'findOne', () => query(approved()));
  t.mock.method(ExtraHoursRequest, 'updateOne', async () => { log.push(['markPaid']); return { modifiedCount: 1 }; });
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(charge));
  t.mock.method(ExtraHoursCharge, 'create', async (docs) => [{ _id: oid(70), ...docs[0], settlementStatus: 'AWAITING_PAYMENT_CHOICE', attempts: [] }]);
  t.mock.method(Wallet, 'findOneAndUpdate', async () => { log.push(['wallet']); return null; });
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', async (filter, update, options) => {
    log.push(['reserve', filter, update, Boolean(options.session)]);
    return reserve ? reserve() : { ...awaiting(), attempts: [update.$push.attempts] };
  });
  t.mock.method(ExtraHoursCharge, 'updateOne', async (filter, update, options) => { log.push(['attemptUpdate', filter, update, options]); return { modifiedCount: 1 }; });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    log.push(['paymob', url, init]);
    if (fetchThrows) throw new TypeError('fetch failed');
    return { ok: paymob.status < 300, status: paymob.status, json: async () => paymob.body };
  });
  return log;
}
const entry = (log, name) => log.find(([step]) => step === name);
const entries = (log, name) => log.filter(([step]) => step === name);

test('#91 gateway - starting a checkout reserves one OPEN attempt, then creates the Paymob intention', async (t) => {
  const log = setup(t);
  const res = await call();

  assert.equal(res.statusCode, 200);
  const [, reserveFilter, reserveUpdate, inSession] = entry(log, 'reserve');
  assert.ok(reserveFilter.$or && reserveFilter.attempts, 'the reservation re-checks that the charge is choosable and has no open checkout');
  assert.equal(inSession, true);
  const attempt = reserveUpdate.$push.attempts;
  assert.equal(attempt.method, 'GATEWAY');
  assert.equal(attempt.status, 'OPEN');
  assert.match(attempt.reference, /^TXN-\d{4}-[0-9A-F]{8}$/);
  assert.equal(reserveUpdate.$set, undefined, 'nothing is settled when a checkout starts');

  // Paymob is called after the transaction has finished.
  assert.ok(log.indexOf(entry(log, 'endSession')) < log.indexOf(entry(log, 'paymob')));
  const [, url, init] = entry(log, 'paymob');
  assert.equal(url, 'https://accept.paymob.com/v1/intention/');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Authorization, 'Token sk_test_x');
  const sent = JSON.parse(init.body);
  assert.equal(sent.amount, 160000, 'EGP 1600 in piasters');
  assert.equal(sent.currency, 'EGP');
  assert.deepEqual(sent.payment_methods, [1234567]);
  assert.deepEqual(sent.items, [{ name: 'Extra hours Winter 2026', amount: 160000, description: 'Extra hours Winter 2026', quantity: 1 }]);
  assert.equal(sent.special_reference, attempt.reference);
  assert.equal(sent.redirection_url, RETURN_URL);
  assert.equal(sent.expiration, 1800);
  assert.equal(sent.billing_data.first_name, 'Mariam');
  assert.equal(sent.billing_data.last_name, 'Test Student');
  assert.equal(sent.billing_data.email, STUDENT.email);
  assert.equal(sent.billing_data.phone_number, PLACEHOLDER_PHONE);
  assert.equal(sent.notification_url, undefined, 'no webhook: payments are verified on return');

  const [, storeFilter, storeUpdate] = entry(log, 'attemptUpdate');
  assert.deepEqual(storeFilter, { _id: oid(70), attempts: { $elemMatch: { reference: attempt.reference, status: 'OPEN' } } });
  assert.deepEqual(storeUpdate, { $set: { 'attempts.$.gatewaySessionId': 'pi_test_abc', 'attempts.$.gatewayOrderId': '653756812' } });

  assert.equal(res.body.redirectUrl, 'https://eg.checkout.paymob.com/?publicKey=pk_test_y&clientSecret=egy_csk_test_secret');
  assert.equal(res.body.reference, attempt.reference);
  assert.equal(res.body.expiresAt.getTime() - attempt.startedAt.getTime(), 30 * 60 * 1000);
  assert.equal(res.body.charge.settlementStatus, 'AWAITING_PAYMENT_CHOICE');
  assert.equal(entry(log, 'wallet'), undefined);
  assert.equal(entry(log, 'markPaid'), undefined, 'the hours are not paid or activated before verification');
});

test('#91 gateway - a failed or cancelled gateway payment can start a new checkout', async (t) => {
  for (const settlementStatus of ['FAILED', 'CANCELLED']) {
    const log = setup(t, { charge: awaiting({ settlementStatus, settlementOption: 'PAY_NOW', paymentMethod: 'GATEWAY', attempts: [{ method: 'GATEWAY', status: settlementStatus, startedAt: new Date() }] }) });
    assert.equal((await call()).statusCode, 200, settlementStatus);
    assert.ok(entry(log, 'paymob'));
    t.mock.reset();
  }
});

test('#91 gateway - a paid, deferred or open charge does not reach Paymob', async (t) => {
  const cases = [
    [awaiting({ settlementStatus: 'PAID', settlementOption: 'PAY_NOW' }), 'CHOICE_ALREADY_MADE'],
    [awaiting({ settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', settlementOption: 'NEXT_INSTALLMENT' }), 'CHOICE_ALREADY_MADE'],
    [awaiting({ attempts: [{ method: 'GATEWAY', status: 'OPEN', startedAt: new Date() }] }), 'PAYMENT_IN_PROGRESS'],
  ];
  for (const [charge, code] of cases) {
    const log = setup(t, { charge });
    const res = await call();
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, code);
    assert.equal(entry(log, 'paymob'), undefined);
    t.mock.reset();
  }
  const log = setup(t, { reserve: () => null });
  const raced = await call();
  assert.equal(raced.statusCode, 409);
  assert.equal(entry(log, 'paymob'), undefined, 'a lost race never creates a second checkout');
});

test('#91 gateway - when Paymob fails, the reserved attempt is released and the student can choose again', async (t) => {
  for (const options of [{ paymob: { status: 401, body: { detail: 'bad key' } } }, { fetchThrows: true }, { paymob: { status: 201, body: {} } }]) {
    const log = setup(t, options);
    const res = await call();
    assert.equal(res.statusCode, 502);
    assert.deepEqual(res.body, { error: 'The payment gateway could not be reached. Please try again later.', code: 'GATEWAY_UNAVAILABLE' });
    const updates = entries(log, 'attemptUpdate');
    assert.equal(updates.length, 1);
    const [, filter, update] = updates[0];
    assert.equal(filter.attempts.$elemMatch.status, 'OPEN');
    assert.equal(update.$set['attempts.$.status'], 'CANCELLED');
    assert.match(update.$set['attempts.$.failureReason'], /GATEWAY_UNAVAILABLE/);
    t.mock.reset();
  }
});

test('#91 gateway - missing Paymob keys or CLIENT_URL return 503 without touching the charge', async (t) => {
  const log = setup(t);
  useEnv(t, { ...ENV, CLIENT_URL: undefined });
  const noClient = await call();
  assert.equal(noClient.statusCode, 503);
  assert.equal(noClient.body.code, 'GATEWAY_NOT_CONFIGURED');
  assert.equal(entry(log, 'reserve'), undefined);

  await assert.rejects(
    () => { useEnv(t, { ...ENV, PAYMOB_SECRET_KEY: undefined }); return createCheckout({ amount: 1, reference: 'TXN-1', description: 'x', customer: STUDENT, returnUrl: RETURN_URL, expiresInSeconds: 60 }); },
    { status: 503, code: 'GATEWAY_NOT_CONFIGURED' },
  );
});

test('#91 gateway - returnUrl must be a page of our own frontend', (t) => {
  useEnv(t);
  assert.equal(checkReturnUrl(RETURN_URL), RETURN_URL);
  for (const bad of ['https://evil.example/steal', 'http://localhost:5174/x', 'javascript:alert(1)', 'not a url', '//localhost:5173/x']) {
    assert.throws(() => checkReturnUrl(bad), { status: 400, code: 'INVALID_RETURN_URL' }, bad);
  }
});

test('#91 gateway - the body needs returnUrl for GATEWAY and refuses it for WALLET', async (t) => {
  const log = setup(t);
  for (const body of [{ method: 'GATEWAY' }, { method: 'WALLET', returnUrl: RETURN_URL }, { method: 'GATEWAY', returnUrl: RETURN_URL, amount: 1 }]) {
    const res = await call({ body });
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  const offSite = await call({ body: { method: 'GATEWAY', returnUrl: 'https://evil.example/' } });
  assert.equal(offSite.statusCode, 400);
  assert.equal(offSite.body.code, 'INVALID_RETURN_URL');
  assert.equal(entry(log, 'reserve'), undefined);
});

test('#91 gateway - the attempt model keeps the reference and Paymob ids, never card data', async () => {
  const charge = new ExtraHoursCharge({
    request: oid(50), student: oid(1), academicTerm: oid(5), totalHours: 2, totalAmount: 1600,
    attempts: [{ method: 'GATEWAY', status: 'OPEN', reference: 'TXN-2026-0000AAAA', gatewaySessionId: 'pi_test_abc', gatewayOrderId: '653756812', startedAt: new Date() }],
  });
  await charge.validate();
  assert.equal(charge.attempts[0].gatewayOrderId, '653756812');
  const withCard = new ExtraHoursCharge({ request: oid(50), student: oid(1), academicTerm: oid(5), totalHours: 2, totalAmount: 1600,
    attempts: [{ method: 'GATEWAY', status: 'OPEN', startedAt: new Date(), cardNumber: '4111111111111111' }] });
  await assert.rejects(() => withCard.validate(), /StrictModeError/);
});

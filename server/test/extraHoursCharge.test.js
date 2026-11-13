import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursCharge, { SETTLEMENT_OPTIONS, SETTLEMENT_STATUSES } from '../models/extraHoursChargeModel.js';
import * as mazen from '../controllers/extraHoursRequestController.js';
import { ensureChargeForRequest, newReference, REFERENCE_PREFIXES } from '../controllers/extraHoursPaymentService.js';

// Run with: node --import ./test/noDatabase.js --test test/extraHoursCharge.test.js
// #88 base: one settlement record per approved extra-hours request.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const SESSION = { id: 'session' };
const approved = (overrides = {}) => ({
  _id: oid(50), status: 'APPROVED', student: { _id: oid(1) }, academicTerm: oid(5), totalHours: 2, totalCost: 1600, ...overrides,
});
const invalid = async (fields) => { try { await new ExtraHoursCharge(fields).validate(); return undefined; } catch (error) { return error; } };
const charge = (overrides = {}) => ({ request: oid(50), student: oid(1), academicTerm: oid(5), totalHours: 2, totalAmount: 1600, ...overrides });
function query(value) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['session', 'lean', 'select']) chain[method] = () => chain;
  return chain;
}

test('settlement options and statuses match the ones Mazen\'s queue filters on (#86)', () => {
  assert.deepEqual([...SETTLEMENT_OPTIONS], mazen.SETTLEMENT_OPTIONS);
  assert.deepEqual([...SETTLEMENT_STATUSES], mazen.SETTLEMENT_STATUSES);
});

test('#90 - a new charge awaits the payment choice with nothing chosen or paid', async () => {
  const doc = new ExtraHoursCharge(charge());
  assert.equal(await invalid(charge()), undefined);
  assert.equal(doc.settlementStatus, 'AWAITING_PAYMENT_CHOICE');
  assert.equal(doc.settlementOption, null);
  assert.equal(doc.paymentMethod, null);
  assert.equal(doc.receipt, null);
  assert.deepEqual([...doc.attempts], []);
  assert.deepEqual([...doc.reversals], []);
});

test('#91 - an attempt stores only the gateway session and outcome; card data is refused', async () => {
  const attempt = { method: 'GATEWAY', status: 'OPEN', gatewaySessionId: 'cs_test_1', startedAt: new Date() };
  assert.equal(await invalid(charge({ attempts: [attempt] })), undefined);
  assert.ok(await invalid(charge({ attempts: [{ ...attempt, cardNumber: '4242424242424242' }] })));
  assert.ok(await invalid(charge({ cvv: '123' })));
});

test('statuses, options, methods and reversal kinds are closed lists', async () => {
  assert.ok((await invalid(charge({ settlementStatus: 'PENDING' })))?.errors.settlementStatus);
  assert.ok((await invalid(charge({ settlementOption: 'LATER' })))?.errors.settlementOption);
  assert.ok((await invalid(charge({ paymentMethod: 'CASH' })))?.errors.paymentMethod);
  const by = { user: oid(4), fullName: 'Coordinator', email: 'c@guc.edu.eg', role: 'coordinator' };
  assert.equal(await invalid(charge({ reversals: [{ kind: 'REFUND', amount: 1600, by, at: new Date() }] })), undefined);
  assert.ok(await invalid(charge({ reversals: [{ kind: 'CHARGEBACK', amount: 1600, by, at: new Date() }] })));
});

test('references carry their prefix and year and differ each time', () => {
  const at = new Date('2026-11-13T10:00:00Z');
  for (const prefix of Object.values(REFERENCE_PREFIXES)) assert.match(newReference(prefix, at), new RegExp(`^${prefix}-2026-[0-9A-F]{8}$`));
  assert.notEqual(newReference('TXN'), newReference('TXN'));
  assert.throws(() => newReference('ABC'));
});

test('#88 - only an approved request gets a charge', async (t) => {
  const create = t.mock.method(ExtraHoursCharge, 'create', async () => { throw new Error('must not be called'); });
  for (const status of ['PENDING', 'REJECTED']) {
    await assert.rejects(ensureChargeForRequest(approved({ status })), { status: 409, code: 'REQUEST_NOT_APPROVED' });
  }
  await assert.rejects(ensureChargeForRequest(null), { code: 'REQUEST_NOT_APPROVED' });
  assert.equal(create.mock.callCount(), 0);
});

test('#88 - an existing charge is returned unchanged', async (t) => {
  const existing = { _id: oid(70), request: oid(50) };
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(existing));
  const create = t.mock.method(ExtraHoursCharge, 'create', async () => { throw new Error('must not be called'); });
  assert.equal(await ensureChargeForRequest(approved(), SESSION), existing);
  assert.equal(create.mock.callCount(), 0);
});

test('#88 - a missing charge is created from the approved quote inside the caller\'s session', async (t) => {
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(null));
  const calls = [];
  t.mock.method(ExtraHoursCharge, 'create', async (docs, options) => { calls.push({ docs, options }); return docs; });
  const created = await ensureChargeForRequest(approved(), SESSION);
  assert.deepEqual(calls[0].docs, [{ request: oid(50), student: String(oid(1)), academicTerm: String(oid(5)), totalHours: 2, totalAmount: 1600 }]);
  assert.equal(calls[0].options.session, SESSION);
  assert.equal(created.totalAmount, 1600);
});

test('#88 - when two first uses race, the loser reads the winner\'s charge', async (t) => {
  const winner = { _id: oid(71), request: oid(50) };
  let reads = 0;
  t.mock.method(ExtraHoursCharge, 'findOne', () => query(reads++ === 0 ? null : winner));
  t.mock.method(ExtraHoursCharge, 'create', async () => { throw Object.assign(new Error('duplicate'), { code: 11000 }); });
  assert.equal(await ensureChargeForRequest(approved()), winner);
});

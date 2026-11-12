import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import Extra from '../models/extraHoursRequestModel.js';
import { listExtraHoursRequests, listFilter, settlementOf } from '../controllers/extraHoursRequestController.js';

// Run with: node --import ./test/noDatabase.js --test test/req85_86.test.js
// #85 search extra-hours requests by student ID; #86 filter by requesting Advisor, Coordinator
// decision, settlement option and settlement status.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const COORDINATOR = { _id: oid(4), role: 'coordinator' };

function query(value, calls = []) {
  const chain = { calls, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'sort', 'populate', 'skip', 'limit']) {
    chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  }
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function call(handler, req) {
  const res = response();
  let nextError;
  await handler({ user: COORDINATOR, params: {}, query: {}, ...req }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const row = (overrides = {}) => ({
  _id: oid(50), draft: oid(9), student: { _id: oid(1), fullName: 'Shahd Reda', email: 'shahd.reda@student.guc.edu.eg', studentId: '61-1234' },
  requestedBy: { _id: oid(2), fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg' }, academicTerm: { _id: oid(5), name: 'Winter 2026' },
  semesterNumber: 7, courses: [], totalHours: 2, totalCost: 1600, status: 'APPROVED', note: '', isPaid: false,
  createdAt: new Date('2026-11-10T10:00:00Z'), ...overrides,
});

test('#86 - settlement is derived from the decision and the payment record', () => {
  assert.deepEqual(settlementOf({ status: 'PENDING', isPaid: false }), { settlementOption: null, settlementStatus: null });
  assert.deepEqual(settlementOf({ status: 'REJECTED', isPaid: false }), { settlementOption: null, settlementStatus: null });
  assert.deepEqual(settlementOf({ status: 'APPROVED', isPaid: false }), { settlementOption: null, settlementStatus: 'AWAITING_PAYMENT_CHOICE' });
  assert.deepEqual(settlementOf({ status: 'APPROVED', isPaid: true }), { settlementOption: 'PAY_NOW', settlementStatus: 'PAID' });
});

test('#85 - search matches student IDs only, as literal text', async (t) => {
  const distinct = t.mock.method(User, 'distinct', async () => [oid(1)]);
  const filter = await listFilter({ search: '61-1.' });
  const [field, criteria] = distinct.mock.calls[0].arguments;
  assert.equal(field, '_id');
  assert.deepEqual(Object.keys(criteria), ['studentId']);
  assert.equal(criteria.studentId.source, '61-1\\.');
  assert.ok(criteria.studentId.test('61-1.'));
  assert.ok(!criteria.studentId.test('61-1234'));
  assert.deepEqual(filter, { student: { $in: [oid(1)] } });
});

test('#86 - requesting Advisor, decision and settlement filters combine', async () => {
  const filter = await listFilter({ status: 'APPROVED', advisorId: String(oid(2)), settlementOption: 'PAY_NOW', settlementStatus: 'PAID' });
  const [decision, advisor, option, settlement] = filter.$and;
  assert.deepEqual(decision, { status: 'APPROVED' });
  assert.ok(advisor.requestedBy.equals(oid(2)));
  assert.deepEqual(option, { status: 'APPROVED', isPaid: true });
  assert.deepEqual(settlement, { status: 'APPROVED', isPaid: true });
  assert.deepEqual(await listFilter({ settlementStatus: 'AWAITING_PAYMENT_CHOICE' }), { status: 'APPROVED', isPaid: { $ne: true } });
  assert.deepEqual(await listFilter({}), {});
});

test('#86 - settlement values without a payment record yet match no request', async () => {
  for (const value of [{ settlementOption: 'NEXT_INSTALLMENT' }, { settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT' }, { settlementStatus: 'REFUNDED' }]) {
    assert.deepEqual(await listFilter(value), { _id: { $exists: false } }, JSON.stringify(value));
  }
});

test('#84-86 - the queue applies the filters, pages newest first and returns settlement on each row', async (t) => {
  t.mock.method(User, 'distinct', async () => [oid(1)]);
  const finds = [];
  t.mock.method(Extra, 'find', (filter) => { const calls = []; finds.push({ filter, calls }); return query([row({ isPaid: true }), row({ _id: oid(51), status: 'PENDING' })], calls); });
  const counts = t.mock.method(Extra, 'countDocuments', async () => 2);
  const res = await call(listExtraHoursRequests, { query: { search: '61-12', advisorId: String(oid(2)), status: 'approved', page: '2', limit: '10' } });
  assert.equal(res.statusCode, 200);
  assert.equal(finds[0].filter.$and.length, 3);
  assert.deepEqual(counts.mock.calls[0].arguments[0], finds[0].filter);
  assert.deepEqual(finds[0].calls.find(([m]) => m === 'sort'), ['sort', { createdAt: -1, _id: -1 }]);
  assert.deepEqual(finds[0].calls.find(([m]) => m === 'skip'), ['skip', 10]);
  const [paid, pending] = res.body.requests;
  assert.equal(paid.settlementOption, 'PAY_NOW');
  assert.equal(paid.settlementStatus, 'PAID');
  assert.equal(pending.settlementStatus, null);
  assert.equal(paid.student.studentId, '61-1234');
  assert.equal(paid.advisor.fullName, 'Dallal Abdelaziz');
  assert.deepEqual([res.body.page, res.body.limit, res.body.total], [2, 10, 2]);
});

test('#85-86 - invalid search and filter values are refused before any database work', async (t) => {
  const find = t.mock.method(Extra, 'find', () => query([]));
  for (const bad of [{ advisorId: 'nope' }, { settlementOption: 'CASH' }, { settlementStatus: 'LATE' }, { search: 'x'.repeat(51) }, { sort: 'name' }]) {
    const res = await call(listExtraHoursRequests, { query: bad });
    assert.equal(res.statusCode, 400, JSON.stringify(bad));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal(find.mock.calls.length, 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import User from '../models/userModel.js';
import { cairoDay, getFinancialRecord, listFinancialRecords, recordDate } from '../controllers/financialRecordController.js';
import router from '../routes/financialRecordRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req98_101.test.js
// #98 list, #99 search, #100 filter and #101 open extra-hours financial records
// (Coordinator / Administrator). The full filtered list also feeds #127's export.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const COORDINATOR = { _id: oid(9), role: 'coordinator' };

function query(value, calls = []) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'populate', 'sort']) chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  return chain;
}
function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function call(handler, { query: q = {}, params = {} } = {}) {
  const res = response();
  let nextError;
  await handler({ user: COORDINATOR, query: q, params }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}
const student = (n, studentId) => ({ _id: oid(n), fullName: `Student ${n}`, studentId, email: `s${n}@student.guc.edu.eg` });
const request = (n) => ({
  _id: oid(n), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED', totalHours: 2, totalCost: 1600,
  courses: [{ courseId: oid(30), code: 'CSEN 702', name: 'Microprocessors', creditHours: 4, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 }],
  responseNote: 'Approved', decidedAt: new Date('2026-11-01T10:00:00Z'),
});
const paid = {
  _id: oid(70), request: oid(50), student: student(1, '61-8100'), totalHours: 2, totalAmount: 1600,
  settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'GATEWAY', transactionReference: 'TXN-2026-0000BBBB',
  receipt: { number: 'RCPT-2026-0000AAAA', kind: 'PAYMENT', issuedAt: new Date('2026-11-10T09:00:00Z') }, settledAt: new Date('2026-11-10T09:00:00Z'),
  createdAt: new Date('2026-11-10T08:50:00Z'), updatedAt: new Date('2026-11-10T09:00:00Z'),
  attempts: [
    { method: 'GATEWAY', status: 'FAILED', reference: 'TXN-2026-0000CCCC', gatewaySessionId: 'pi_test_1', gatewayOrderId: '1', gatewayTransactionId: '111', failureReason: 'Declined', startedAt: new Date('2026-11-10T08:50:00Z'), completedAt: new Date('2026-11-10T08:52:00Z') },
    { method: 'GATEWAY', status: 'SUCCEEDED', reference: 'TXN-2026-0000BBBB', gatewaySessionId: 'pi_test_2', gatewayOrderId: '2', gatewayTransactionId: '573456443', startedAt: new Date('2026-11-10T08:55:00Z'), completedAt: new Date('2026-11-10T09:00:00Z') },
  ],
  reversals: [],
};
// Cancelled by staff at 22:30 UTC on 13 Nov, which is 00:30 on 14 Nov in Cairo.
const cancelledDeferral = {
  _id: oid(71), request: oid(51), student: student(2, '58-1234'), totalHours: 1, totalAmount: 1000,
  settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'CANCELLED', paymentMethod: null, transactionReference: null,
  deferredChargeReference: 'DEF-2026-0000DDDD', installment: { academicTerm: null, label: 'Spring 2027' },
  receipt: { number: 'RCPT-2026-0000EEEE', kind: 'DEFERRAL', issuedAt: new Date('2026-11-05T10:00:00Z') }, settledAt: new Date('2026-11-05T10:00:00Z'),
  createdAt: new Date('2026-11-05T10:00:00Z'), updatedAt: new Date('2026-11-13T22:30:00Z'), attempts: [],
  reversals: [{ _id: oid(80), kind: 'CANCELLATION', amount: 1000, note: 'Request cancelled', by: { user: oid(9), fullName: 'The Coordinator', email: 'coordinator@guc.edu.eg', role: 'coordinator' }, at: new Date('2026-11-13T22:30:00Z') }],
};

function setup(t, { charges = [paid, cancelledDeferral], requests = [request(50), request(51)], studentIds = [] } = {}) {
  const calls = [];
  t.mock.method(ExtraHoursCharge, 'find', (filter) => { calls.push(['charges', filter]); return query(charges, calls); });
  t.mock.method(ExtraHoursCharge, 'findOne', (filter) => { calls.push(['charge', filter]); return query(charges[0] ?? null, calls); });
  t.mock.method(ExtraHoursRequest, 'find', (filter) => { calls.push(['requests', filter]); return query(requests, calls); });
  t.mock.method(ExtraHoursRequest, 'findOne', (filter) => { calls.push(['request', filter]); return query(requests[0] ?? null, calls); });
  t.mock.method(User, 'distinct', async (field, filter) => { calls.push(['students', field, filter]); return studentIds; });
  return calls;
}
const chargeFilter = (calls) => calls.find(([name]) => name === 'charges')[1];

test('#98-101 - the routes are for signed-in Coordinators and Administrators only', () => {
  const routes = router.stack.map((layer) => ({ path: layer.route.path, methods: Object.keys(layer.route.methods), handlers: layer.route.stack.length }));
  // The #102 refund/cancel routes follow these; test/req102.test.js covers them.
  assert.deepEqual(routes.slice(0, 2), [{ path: '/', methods: ['get'], handlers: 3 }, { path: '/:recordId', methods: ['get'], handlers: 3 }]);
  const roleCheck = router.stack[0].route.stack[1].handle;
  for (const [role, allowed] of [['coordinator', true], ['administrator', true], ['advisor', false], ['advising_student', false]]) {
    let passed = false;
    const res = response();
    roleCheck({ user: { role } }, res, () => { passed = true; });
    assert.equal(passed, allowed, role);
  }
});

test('#98 - each record shows the student, request, amount, option, reference, relevant date and status, newest first', async (t) => {
  const calls = setup(t);
  const res = await call(listFinancialRecords);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(chargeFilter(calls), { settlementStatus: { $ne: 'AWAITING_PAYMENT_CHOICE' } }, 'records are charges with a choice made');
  assert.equal(res.body.total, 2);
  const [first, second] = res.body.records;
  assert.equal(first.requestId, String(oid(51)), 'the cancellation (13 Nov) is newer than the payment (10 Nov)');
  assert.deepEqual(first.recordDate, new Date('2026-11-13T22:30:00Z'));
  assert.deepEqual(second, {
    id: String(oid(50)), requestId: String(oid(50)), chargeId: String(oid(70)),
    student: { id: String(oid(1)), fullName: 'Student 1', studentId: '61-8100', email: 's1@student.guc.edu.eg' },
    termName: 'Winter 2026', totalHours: 2, totalAmount: 1600, settlementOption: 'PAY_NOW', settlementStatus: 'PAID',
    paymentMethod: 'GATEWAY', transactionReference: 'TXN-2026-0000BBBB', deferredChargeReference: null, installment: null,
    receiptId: 'RCPT-2026-0000AAAA', recordDate: new Date('2026-11-10T09:00:00Z'), settledAt: new Date('2026-11-10T09:00:00Z'),
    createdAt: new Date('2026-11-10T08:50:00Z'),
  });
  assert.equal(first.deferredChargeReference, 'DEF-2026-0000DDDD');
});

test('#98 - the relevant date is when the current status came about', () => {
  assert.deepEqual(recordDate(paid), new Date('2026-11-10T09:00:00Z'), 'paid: the payment');
  assert.deepEqual(recordDate({ ...cancelledDeferral, settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', reversals: [] }), new Date('2026-11-05T10:00:00Z'), 'deferred: the confirmation');
  assert.deepEqual(recordDate(cancelledDeferral), new Date('2026-11-13T22:30:00Z'), 'cancelled by staff: the cancellation');
  assert.deepEqual(recordDate({ ...paid, settlementStatus: 'REFUNDED', reversals: [{ kind: 'REFUND', at: new Date('2026-11-12T08:00:00Z') }] }), new Date('2026-11-12T08:00:00Z'), 'refunded: the refund');
  const failed = { settlementStatus: 'FAILED', settlementOption: 'PAY_NOW', attempts: [paid.attempts[0], { status: 'FAILED', startedAt: new Date('2026-11-11T08:00:00Z'), completedAt: new Date('2026-11-11T08:03:00Z') }] };
  assert.deepEqual(recordDate(failed), new Date('2026-11-11T08:03:00Z'), 'failed gateway payment: the last attempt');
  assert.deepEqual(recordDate({ ...failed, settlementStatus: 'CANCELLED' }), new Date('2026-11-11T08:03:00Z'), 'cancelled gateway payment: the last attempt');
});

test('#99 - search matches a student ID, request ID, transaction or deferred-charge reference as literal text', async (t) => {
  let calls = setup(t, { studentIds: [oid(1)] });
  await call(listFinancialRecords, { query: { search: '61-81' } });
  const [, field, userFilter] = calls.find(([name]) => name === 'students');
  assert.equal(field, '_id');
  assert.ok(userFilter.studentId.test('61-8100'));
  const { $or } = chargeFilter(calls);
  assert.deepEqual($or[0], { student: { $in: [oid(1)] } });
  assert.ok($or[1].transactionReference.test('TXN-2026-0000BBBB') === false);
  assert.equal($or.length, 4, 'not a request id, so no request match');
  t.mock.reset();

  calls = setup(t);
  await call(listFinancialRecords, { query: { search: 'txn-2026-0000b' } });
  const byReference = chargeFilter(calls).$or;
  assert.ok(byReference[1].transactionReference.test('TXN-2026-0000BBBB'), 'case-insensitive partial match');
  assert.ok(byReference[3]['attempts.reference'].test('TXN-2026-0000BBBB'), 'a failed attempt\'s reference is found too');
  assert.ok(byReference[2].deferredChargeReference.test('XTXN-2026-0000BX'));
  t.mock.reset();

  calls = setup(t);
  await call(listFinancialRecords, { query: { search: String(oid(50)) } });
  assert.deepEqual(chargeFilter(calls).$or.slice(-2), [{ request: oid(50) }, { _id: oid(50) }]);
  t.mock.reset();

  calls = setup(t);
  await call(listFinancialRecords, { query: { search: ' A1B00F ', status: 'PAID' } });
  const fragmentFilter = chargeFilter(calls);
  assert.equal(fragmentFilter.settlementStatus, 'PAID');
  assert.deepEqual(fragmentFilter.$or.slice(-2), ['$request', '$_id'].map((field) => ({
    $expr: { $regexMatch: { input: { $ifNull: [{ $toString: field }, ''] }, regex: 'a1b00f' } },
  })));
  t.mock.reset();

  calls = setup(t);
  await call(listFinancialRecords, { query: { search: 'DEF-2026-00.0' } });
  const literal = chargeFilter(calls).$or[2].deferredChargeReference;
  assert.ok(literal.test('DEF-2026-00.0') && !literal.test('DEF-2026-0000'), 'regex characters are literal');
});

test('#100 - filter by settlement option and status, and by Cairo calendar day of the relevant date', async (t) => {
  let calls = setup(t);
  await call(listFinancialRecords, { query: { settlementOption: 'next_installment', status: 'cancelled' } });
  assert.deepEqual(chargeFilter(calls), { settlementStatus: 'CANCELLED', settlementOption: 'NEXT_INSTALLMENT' });
  t.mock.reset();

  assert.equal(cairoDay(new Date('2026-11-13T22:30:00Z')), '2026-11-14');
  setup(t);
  const day14 = await call(listFinancialRecords, { query: { fromDate: '2026-11-14', toDate: '2026-11-14' } });
  assert.deepEqual(day14.body.records.map((row) => row.requestId), [String(oid(51))], 'cancelled at 00:30 Cairo time on 14 Nov');
  const upTo13 = await call(listFinancialRecords, { query: { toDate: '2026-11-13' } });
  assert.deepEqual(upTo13.body.records.map((row) => row.requestId), [String(oid(50))]);
  const from10 = await call(listFinancialRecords, { query: { fromDate: '2026-11-10' } });
  assert.equal(from10.body.total, 2, 'both ends are inclusive');
});

test('#100 - invalid filters are 400 INVALID_QUERY and read nothing', async (t) => {
  const calls = setup(t);
  for (const q of [
    { status: 'AWAITING_PAYMENT_CHOICE' }, { status: 'LOST' }, { settlementOption: 'LATER' }, { fromDate: '2026-02-30' },
    { fromDate: '13/11/2026' }, { fromDate: '2026-11-14', toDate: '2026-11-13' }, { page: '2' }, { search: 'x'.repeat(101) },
  ]) {
    const res = await call(listFinancialRecords, { query: q });
    assert.equal(res.statusCode, 400, JSON.stringify(q));
    assert.equal(res.body.code, 'INVALID_QUERY');
  }
  assert.equal(calls.length, 0);
});

test('#101 - a record opens by its request id with the student, courses, approval, every attempt and every reversal', async (t) => {
  const calls = setup(t, { charges: [cancelledDeferral], requests: [request(51)] });
  const res = await call(getFinancialRecord, { params: { recordId: String(oid(51)) } });

  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.find(([name]) => name === 'charge')[1], { request: String(oid(51)), settlementStatus: { $ne: 'AWAITING_PAYMENT_CHOICE' } });
  const { record } = res.body;
  assert.equal(record.id, String(oid(51)));
  assert.equal(record.student.studentId, '58-1234');
  assert.equal(record.courses[0].code, 'CSEN 702');
  assert.deepEqual(record.approval, { note: 'Approved', decidedAt: new Date('2026-11-01T10:00:00Z') });
  assert.deepEqual(record.receipt, { number: 'RCPT-2026-0000EEEE', kind: 'DEFERRAL', issuedAt: new Date('2026-11-05T10:00:00Z') });
  assert.deepEqual(record.reversals, [{
    id: String(oid(80)), kind: 'CANCELLATION', amount: 1000, note: 'Request cancelled',
    by: { fullName: 'The Coordinator', email: 'coordinator@guc.edu.eg', role: 'coordinator' }, at: new Date('2026-11-13T22:30:00Z'), walletTransactionId: null,
  }]);
  t.mock.reset();

  setup(t, { charges: [paid], requests: [request(50)] });
  const { record: paidRecord } = (await call(getFinancialRecord, { params: { recordId: String(oid(50)) } })).body;
  assert.deepEqual(paidRecord.attempts.map((row) => [row.reference, row.status, row.gatewayTransactionId, row.gatewaySessionId]), [
    ['TXN-2026-0000CCCC', 'FAILED', '111', 'pi_test_1'], ['TXN-2026-0000BBBB', 'SUCCEEDED', '573456443', 'pi_test_2'],
  ]);
});

test('#101 - an unknown or not-yet-settled record is 404; a malformed id is 400', async (t) => {
  setup(t, { charges: [] });
  const missing = await call(getFinancialRecord, { params: { recordId: String(oid(99)) } });
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(missing.body, { error: 'Financial record not found', code: 'RECORD_NOT_FOUND' });
  const malformed = await call(getFinancialRecord, { params: { recordId: 'abc' } });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body.code, 'INVALID_ID');
});

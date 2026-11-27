import assert from 'node:assert/strict';
import test from 'node:test';
import Extra from '../models/extraHoursRequestModel.js';
import Charge from '../models/extraHoursChargeModel.js';
import User from '../models/userModel.js';
import { builderFixture, id } from './advisingBuilderFixture.js';
import { listExtraHoursRequests, getExtraHoursRequest, listDraftExtraHoursRequests, settlementOf } from '../controllers/extraHoursRequestController.js';

function fixture(t) {
  const f = builderFixture(t);
  f.addRequest = (number, status = 'APPROVED', extra = {}) => {
    const row = { _id: id(number), draft: f.draft._id, student: f.student._id, academicTerm: f.term._id,
      requestedBy: f.advisor._id, semesterNumber: 6, status, isPaid: false, courses: [], totalHours: 2, totalCost: 1600,
      createdAt: new Date(Date.UTC(2026, 10, 10, 10, number % 60)).toISOString(), ...extra };
    f.store.get(Extra).push(row); return row;
  };
  f.addCharge = (request, status, option = 'PAY_NOW', extra = {}) => {
    const row = { _id: id(Number.parseInt(request._id, 16) + 10000), request: request._id,
      settlementStatus: status, settlementOption: option, ...extra };
    f.store.get(Charge).push(row); return row;
  };
  return f;
}
async function call(handler, f, { query = {}, params = {} } = {}) {
  const res = { statusCode: 200, status(value) { this.statusCode = value; return this; }, json(body) { this.body = body; return this; } };
  await handler({ user: f.coordinator, query, params }, res, (error) => { throw error; });
  return res;
}
const list = (f, query) => call(listExtraHoursRequests, f, { query });

test('#84/#86 charge state overrides flags, with legacy paid and unchosen fallbacks', () => {
  assert.deepEqual(settlementOf({ status: 'PENDING', isPaid: true }), { settlementOption: null, settlementStatus: null });
  assert.deepEqual(settlementOf({ status: 'APPROVED', isPaid: false }), { settlementOption: null, settlementStatus: 'AWAITING_PAYMENT_CHOICE' });
  assert.deepEqual(settlementOf({ status: 'APPROVED', isPaid: true }), { settlementOption: 'PAY_NOW', settlementStatus: 'PAID' });
  assert.deepEqual(settlementOf({ status: 'APPROVED', isPaid: true }, { settlementOption: 'PAY_NOW', settlementStatus: 'REFUNDED' }),
    { settlementOption: 'PAY_NOW', settlementStatus: 'REFUNDED' });
});

test('#86 all settlement states match real charges; unchosen and legacy paid requests also match', async (t) => {
  const f = fixture(t);
  const states = ['PAID', 'DEFERRED_TO_NEXT_INSTALLMENT', 'FAILED', 'CANCELLED', 'REFUNDED'];
  for (const [i, status] of states.entries()) f.addCharge(f.addRequest(200 + i), status, status === 'DEFERRED_TO_NEXT_INSTALLMENT' ? 'NEXT_INSTALLMENT' : 'PAY_NOW');
  f.addRequest(210); f.addRequest(211, 'APPROVED', { isPaid: true });
  f.addRequest(212, 'PENDING'); f.addRequest(213, 'REJECTED'); f.addRequest(214, 'WITHDRAWN');
  for (const status of [...states, 'AWAITING_PAYMENT_CHOICE']) {
    const res = await list(f, { settlementStatus: status });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total, status === 'PAID' ? 2 : 1, status);
    assert.ok(res.body.requests.every((row) => row.settlementStatus === status), status);
  }
  assert.deepEqual((await list(f, { settlementOption: 'NEXT_INSTALLMENT' })).body.requests.map((row) => row.id), [id(201)]);
  assert.equal((await list(f, { settlementOption: 'PAY_NOW', settlementStatus: 'AWAITING_PAYMENT_CHOICE' })).body.total, 0);
  assert.deepEqual(f.writes, [], 'Staff readers must never create a charge or update requests');
});

test('#85/#86 search, requesting Advisor, decision and settlement combine before paging and count', async (t) => {
  const f = fixture(t);
  for (let i = 0; i < 7; i++) f.addCharge(f.addRequest(300 + i), i % 2 ? 'FAILED' : 'PAID');
  const otherAdvisor = { ...f.advisor, _id: id(900), fullName: 'Previous Advisor' };
  f.store.get(User).push(otherAdvisor);
  f.addCharge(f.addRequest(320, 'APPROVED', { requestedBy: otherAdvisor._id }), 'FAILED');
  const query = { search: '61-12', advisorId: f.advisor._id, status: 'APPROVED', settlementOption: 'PAY_NOW', settlementStatus: 'FAILED', page: 2, limit: 2 };
  const res = await list(f, query);
  assert.equal(res.body.total, 3);
  assert.deepEqual([res.body.page, res.body.limit, res.body.requests.length], [2, 2, 1]);
  assert.equal(res.body.requests[0].id, id(301));
  assert.equal((await list(f, { ...query, search: '61-1.' })).body.total, 0, 'Search escapes regex metacharacters');
});

test('#84 detail and draft history show identical deferred references, installment and confirmation', async (t) => {
  const f = fixture(t);
  const request = f.addRequest(400, 'APPROVED', { hoursActivated: true, decidedAt: '2026-11-10T10:00:00Z', responseNote: 'Approved' });
  f.addCharge(request, 'DEFERRED_TO_NEXT_INSTALLMENT', 'NEXT_INSTALLMENT', {
    deferredChargeReference: 'DEF-2026-12345678', installment: { label: 'Spring 2027' },
    receipt: { number: 'RCPT-2026-12345678' }, settledAt: '2026-11-11T10:00:00Z',
  });
  const detail = (await call(getExtraHoursRequest, f, { params: { id: request._id } })).body.request;
  const history = (await call(listDraftExtraHoursRequests, f, { params: { draftId: f.draft._id } })).body.requests[0];
  assert.deepEqual(detail, history);
  assert.equal(detail.settlementStatus, 'DEFERRED_TO_NEXT_INSTALLMENT');
  assert.equal(detail.deferredChargeReference, 'DEF-2026-12345678');
  assert.equal(detail.installment, 'Spring 2027');
  assert.equal(detail.receiptId, 'RCPT-2026-12345678');
  assert.equal(detail.hoursActivated, true);
});

test('the queue prioritizes pending cancellations by cancellation date before paging', async (t) => {
  const f = fixture(t);
  const recentCancellation = f.addRequest(120, 'APPROVED', {
    cancellation: { status: 'PENDING', requestedAt: '2026-11-22T10:00:00Z' },
  });
  const olderCancellation = f.addRequest(121, 'APPROVED', {
    cancellation: { status: 'PENDING', requestedAt: '2026-11-21T10:00:00Z' },
  });
  const ordinary = f.addRequest(122, 'APPROVED', { cancellation: { status: 'REJECTED', requestedAt: '2026-11-23T10:00:00Z' } });
  const earlier = f.addRequest(123, 'PENDING', { createdAt: '2026-11-09T10:00:00Z' });

  for (const [page, row] of [recentCancellation, olderCancellation, ordinary, earlier].entries()) {
    const { body } = await list(f, { page: page + 1, limit: 1 });
    assert.equal(body.total, 4);
    assert.deepEqual(body.requests.map(({ id }) => id), [row._id]);
  }
  const mixed = (await list(f, { page: 1, limit: 3 })).body;
  assert.deepEqual(mixed.requests.map(({ id }) => id), [recentCancellation._id, olderCancellation._id, ordinary._id]);
  const filtered = (await list(f, { cancellationStatus: 'PENDING', limit: 3 })).body;
  assert.equal(filtered.total, 2);
  assert.deepEqual(filtered.requests.map(({ id }) => id), [recentCancellation._id, olderCancellation._id]);
});

test('#86 malformed filters are refused without reading requests', async (t) => {
  const f = fixture(t);
  const find = t.mock.method(Extra, 'find', () => { throw new Error('No reads expected'); });
  const aggregate = t.mock.method(Extra, 'aggregate', () => { throw new Error('No reads expected'); });
  for (const query of [{ advisorId: 'nope' }, { settlementOption: 'CASH' }, { settlementStatus: 'LATE' }, { search: 'x'.repeat(51) }, { sort: 'name' }]) {
    const res = await list(f, query);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(find.mock.callCount(), 0);
  assert.equal(aggregate.mock.callCount(), 0);
});

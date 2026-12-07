import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import LostItem from '../models/lostItemModel.js';
import LostItemClaim from '../models/lostItemClaimModel.js';
import lostFoundRoutes from '../routes/lostFoundRoutes.js';
import { requireLostFoundViewer } from '../middleware/lostFoundMiddleware.js';
import { getStaffItem, listStaffItems } from '../controllers/lostFoundInventoryController.js';
import { LOST_FOUND_WORKERS } from '../config/lostFound.js';

// Run with: npm run test:lost-found (database disabled by test/noDatabase.js)
// Lost & Found Hub (Sprint 3): staff inventory and claimed-item history (GET /staff/items, GET /staff/items/:id).
// Queries are mocked and recorded; item detail lookups apply the controller's filter to an in-memory list. These tests
// check the filters and responses our code produces; they cannot prove MongoDB's real query or TTL behaviour.

const oid = () => new mongoose.Types.ObjectId();
const DAY = 86400000;
const FUTURE = new Date(Date.now() + 365 * DAY);
const PAST = new Date(Date.now() - DAY);
const same = (a, b) => String(a) === String(b);
const ALL = ['A', 'B', 'C', 'D'];

function matches(doc, filter) {
  return Object.entries(filter).every(([key, condition]) => {
    const value = doc[key];
    if (condition && typeof condition === 'object' && !(condition instanceof mongoose.Types.ObjectId)) {
      if ('$gt' in condition) return value > condition.$gt;
      if ('$in' in condition) return condition.$in.some((entry) => same(entry, value));
      return false;
    }
    return same(value, condition);
  });
}
function chain(result) {
  const query = { modifiers: {}, populates: [] };
  for (const name of ['sort', 'skip', 'limit', 'select', 'lean']) {
    query[name] = (arg) => { query.modifiers[name] = arg; return query; };
  }
  query.populate = (path) => { query.populates.push(path); return query; };
  query.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return query;
}

function setup(t, { items = [], total = items.length, terms = [], years = [], counts = [], claims = [] } = {}) {
  const state = { find: [], findOne: [], count: [], itemAggregate: [], distinct: [], claimAggregate: [], claimFind: [] };
  t.mock.method(LostItem, 'find', (filter) => { const query = chain(items); state.find.push({ filter, query }); return query; });
  t.mock.method(LostItem, 'findOne', (filter) => {
    const query = chain(items.find((item) => matches(item, filter)) ?? null);
    state.findOne.push({ filter, query });
    return query;
  });
  t.mock.method(LostItem, 'countDocuments', async (filter) => { state.count.push(filter); return total; });
  t.mock.method(LostItem, 'aggregate', async (pipeline) => { state.itemAggregate.push(pipeline); return terms; });
  t.mock.method(LostItem, 'distinct', async (field, filter) => { state.distinct.push({ field, filter }); return years; });
  t.mock.method(LostItemClaim, 'aggregate', async (pipeline) => { state.claimAggregate.push(pipeline); return counts; });
  t.mock.method(LostItemClaim, 'find', (filter) => { const query = chain(claims); state.claimFind.push({ filter, query }); return query; });
  return state;
}

const WORKER_A = { _id: oid(), fullName: 'Hisham Fouad', email: LOST_FOUND_WORKERS.A, role: 'staff', isActive: true };
const COORDINATOR = { _id: oid(), fullName: 'Coordinator', email: 'coordinator@guc.edu.eg', role: 'coordinator', isActive: true };
const STUDENT = { _id: oid(), fullName: 'Student One', email: 'student1@student.guc.edu.eg', role: 'normal_student', studentId: '61-2436' };
const asWorker = (query = {}) => ({ user: WORKER_A, lostFoundBuildings: ['A'], query, params: {} });
const asCoordinator = (query = {}) => ({ user: COORDINATOR, lostFoundBuildings: [...ALL], query, params: {} });

const found = (overrides = {}) => ({
  _id: oid(), name: 'Black backpack', category: 'BAGS', description: 'Laptop sleeve', roomBuilding: 'A', status: 'FOUND',
  inventoryReference: 'A1', registeredBy: { _id: WORKER_A._id, fullName: 'Hisham Fouad' }, dateReceived: new Date(),
  retainUntil: FUTURE, academicTerm: oid(), termName: 'Winter 2026', academicYear: '2026/2027', ...overrides,
});
const claimed = (overrides = {}) => found({
  status: 'CLAIMED', inventoryReference: 'A2', claimedBy: { _id: STUDENT._id, fullName: 'Student One' }, claimedStudentId: '61-2436',
  collectedAt: new Date(), handedOverBy: { _id: WORKER_A._id, fullName: 'Hisham Fouad' }, acceptedClaim: oid(), ...overrides,
});

function fakeResponse() {
  return {
    statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}
async function call(handler, req) {
  const res = fakeResponse();
  await handler(req, res);
  return res;
}
const routeOf = (path, method) => lostFoundRoutes.stack.find((layer) => layer.route?.path === path && layer.route.methods[method])?.route;
const isRetained = (filter) => filter.retainUntil?.$gt instanceof Date && Math.abs(filter.retainUntil.$gt.getTime() - Date.now()) < 5000;

// ---- Routes

test('inventory routes are read-only and open only to building workers and Coordinators', () => {
  for (const [path, handler] of [['/staff/items', listStaffItems], ['/staff/items/:id', getStaffItem]]) {
    const route = routeOf(path, 'get');
    assert.equal(route.stack[0].handle, requireLostFoundViewer, path);
    assert.equal(route.stack.at(-1).handle, handler);
    for (const method of ['post', 'put', 'patch', 'delete']) assert.equal(routeOf(path, method), undefined, `${method} ${path}`);
  }
  const allowed = (user) => {
    let nextCalled = false;
    const res = fakeResponse();
    requireLostFoundViewer({ user }, res, () => { nextCalled = true; });
    return nextCalled || res.statusCode;
  };
  assert.equal(allowed(WORKER_A), true);
  assert.equal(allowed(COORDINATOR), true);
  for (const user of [STUDENT, { role: 'advisor', isActive: true, email: LOST_FOUND_WORKERS.B }, { role: 'administrator', isActive: true },
    { role: 'staff', isActive: true, email: 'other.staff@guc.edu.eg' }]) {
    assert.equal(allowed(user), 403, user.role);
  }
});

// ---- List

test('a worker lists FOUND and CLAIMED items of their own building within retention, with private and collection details', async (t) => {
  const items = [found(), claimed()];
  const state = setup(t, { items, total: 2, counts: [{ _id: items[0]._id, count: 2 }] });
  const res = await call(listStaffItems, asWorker());
  const [{ filter, query }] = state.find;
  assert.deepEqual(filter.roomBuilding, { $in: ['A'] });
  assert.ok(isRetained(filter));
  assert.equal('status' in filter, false); // both FOUND and CLAIMED
  assert.equal(state.count[0], filter);
  assert.deepEqual(query.modifiers.sort, { dateReceived: -1, _id: -1 });
  assert.deepEqual([query.modifiers.skip, query.modifiers.limit], [0, 20]);
  assert.deepEqual(query.populates, ['registeredBy', 'claimedBy', 'handedOverBy']);

  const [open, history] = res.body.items;
  assert.equal(open.inventoryReference, 'A1');
  assert.equal(open.pendingClaimCount, 2);
  assert.equal(open.hasPendingClaims, true);
  assert.equal(open.claimedBy, null);
  assert.equal(history.status, 'CLAIMED');
  assert.deepEqual(history.claimedBy, { id: String(STUDENT._id), fullName: 'Student One', studentId: '61-2436' });
  assert.deepEqual(history.handedOverBy, { id: String(WORKER_A._id), fullName: 'Hisham Fouad' });
  assert.ok(history.collectedAt instanceof Date);
  assert.equal(history.pendingClaimCount, 0);
  assert.deepEqual(res.body.academicTerm, undefined);
  assert.equal(res.body.total, 2);

  const [{ $match }] = state.claimAggregate[0];
  assert.equal($match.status, 'PENDING');
  assert.ok(isRetained($match));

  await call(listStaffItems, asWorker({ status: 'CLAIMED', page: '2', limit: '5' }));
  assert.equal(state.find[1].filter.status, 'CLAIMED');
  assert.deepEqual([state.find[1].query.modifiers.skip, state.find[1].query.modifiers.limit], [5, 5]);
});

test('a Coordinator sees all four buildings and may narrow to one; a worker asking for another building is refused', async (t) => {
  const state = setup(t);
  await call(listStaffItems, asCoordinator());
  assert.deepEqual(state.find[0].filter.roomBuilding, { $in: ALL });
  await call(listStaffItems, asCoordinator({ building: 'B' }));
  assert.deepEqual(state.find[1].filter.roomBuilding, { $in: ['B'] });

  const refused = await call(listStaffItems, asWorker({ building: 'B' }));
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.body.code, 'WRONG_BUILDING');
  assert.equal(state.find.length, 2);
});

test('search covers name, description and reference literally; filters and the Cairo received-day range map to queries', async (t) => {
  const state = setup(t);
  const termId = String(oid());
  await call(listStaffItems, asWorker({ search: 'a1(', category: 'KEYS', academicTermId: termId, academicYear: '2026/2027',
    fromDate: '2026-11-01', toDate: '2026-11-30' }));
  const [{ filter }] = state.find;
  const [byName, byDescription, byReference] = filter.$or;
  assert.ok(byName.name.test('Case A1(') && byDescription.description.test('a1( mark') && byReference.inventoryReference.test('A1('));
  assert.equal(byReference.inventoryReference.test('A12'), false);
  assert.equal(filter.category, 'KEYS');
  assert.equal(filter.academicTerm, termId);
  assert.equal(filter.academicYear, '2026/2027');
  const day = { $dateToString: { format: '%Y-%m-%d', date: '$dateReceived', timezone: 'Africa/Cairo' } };
  assert.deepEqual(filter.$expr, { $and: [{ $gte: [day, '2026-11-01'] }, { $lte: [day, '2026-11-30'] }] });
});

test('invalid inventory queries return 400 INVALID_QUERY without querying', async (t) => {
  const state = setup(t);
  for (const query of [{ status: 'EXPIRED' }, { fromDate: '2026-12-02', toDate: '2026-12-01' }, { academicYear: '2026' },
    { academicTermId: 'abc' }, { unknown: 'x' }, { limit: '101' }, { fromDate: '2026-02-30' }]) {
    const res = await call(listStaffItems, asWorker(query));
    assert.equal(res.statusCode, 400, JSON.stringify(query));
    assert.equal(res.body.code, 'INVALID_QUERY');
  }
  assert.equal(state.find.length + state.count.length + state.itemAggregate.length + state.distinct.length, 0);
});

test('filter options come only from retained items in the viewable buildings', async (t) => {
  const termId = oid();
  const state = setup(t, { terms: [{ _id: termId, name: 'Winter 2026' }], years: ['2025/2026', null, '2026/2027'] });
  const res = await call(listStaffItems, asWorker({ status: 'FOUND', search: 'bag' }));
  assert.deepEqual(res.body.filterOptions, { terms: [{ id: String(termId), name: 'Winter 2026' }], academicYears: ['2026/2027', '2025/2026'] });
  const [{ $match }] = state.itemAggregate[0];
  assert.deepEqual($match.roomBuilding, { $in: ['A'] });
  assert.ok(isRetained($match));
  assert.equal('status' in $match || '$or' in $match, false);
  const [{ field, filter }] = state.distinct;
  assert.equal(field, 'academicYear');
  assert.deepEqual(filter.roomBuilding, { $in: ['A'] });
  assert.ok(isRetained(filter));
});

// ---- Detail

test('item detail returns the staff view with its retained claim history in the staff claim shape', async (t) => {
  const item = claimed();
  const claims = [
    { _id: oid(), item: { _id: item._id, name: item.name, category: 'BAGS', inventoryReference: 'A2', status: 'CLAIMED' },
      student: { _id: STUDENT._id, fullName: 'Student One', email: STUDENT.email }, studentId: '61-2436', building: 'A',
      status: 'ACCEPTED', resolution: 'STAFF_DECISION', decidedBy: { _id: WORKER_A._id, fullName: 'Hisham Fouad' },
      decidedAt: new Date(), decisionNote: 'Verified', createdAt: new Date() },
    { _id: oid(), item: { _id: item._id, name: item.name, category: 'BAGS', inventoryReference: 'A2', status: 'CLAIMED' },
      student: { _id: oid(), fullName: 'Student Two', email: 'student2@student.guc.edu.eg' }, studentId: '58-12345', building: 'A',
      status: 'REJECTED', resolution: 'ITEM_CLAIMED_BY_ANOTHER', decidedBy: { _id: WORKER_A._id, fullName: 'Hisham Fouad' },
      decidedAt: new Date(), decisionNote: null, createdAt: new Date() },
  ];
  const state = setup(t, { items: [item], claims });
  const res = await call(getStaffItem, { ...asWorker(), params: { id: String(item._id) } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.item.inventoryReference, 'A2');
  assert.equal(res.body.item.claimedBy.studentId, '61-2436');
  assert.equal(res.body.item.pendingClaimCount, 0);
  assert.equal(res.body.claims.length, 2);
  for (const claim of res.body.claims) {
    assert.deepEqual(Object.keys(claim), ['id', 'status', 'building', 'requestedAt', 'student', 'item', 'decidedBy', 'decidedAt', 'decisionNote', 'resolution']);
  }
  assert.equal(res.body.claims[1].resolution, 'ITEM_CLAIMED_BY_ANOTHER');

  const [{ filter: itemFilter }] = state.findOne;
  assert.deepEqual(itemFilter.roomBuilding, { $in: ['A'] });
  assert.ok(isRetained(itemFilter));
  const [{ filter: claimFilter, query }] = state.claimFind;
  assert.ok(same(claimFilter.item, item._id));
  assert.ok(isRetained(claimFilter));
  assert.deepEqual(query.populates, ['student', 'item', 'decidedBy']);
});

test('item detail is 404 outside the viewable buildings or past retention, and 400 for a malformed id', async (t) => {
  const inB = found({ roomBuilding: 'B', inventoryReference: 'B1' });
  const expired = found({ retainUntil: PAST });
  const state = setup(t, { items: [inB, expired] });
  for (const item of [inB, expired, { _id: oid() }]) {
    const res = await call(getStaffItem, { ...asWorker(), params: { id: String(item._id) } });
    assert.equal(res.statusCode, 404);
    assert.equal(res.body.code, 'ITEM_NOT_FOUND');
  }
  assert.equal(state.claimFind.length, 0); // claims of an unauthorized item are never read
  const coordinatorView = await call(getStaffItem, { ...asCoordinator(), params: { id: String(inB._id) } });
  assert.equal(coordinatorView.statusCode, 200);
  const malformed = await call(getStaffItem, { ...asWorker(), params: { id: 'abc' } });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body.code, 'INVALID_ID');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import LostItem from '../models/lostItemModel.js';
import LostItemClaim from '../models/lostItemClaimModel.js';
import LostFoundCounter from '../models/lostFoundCounterModel.js';
import AcademicTerm from '../models/termModel.js';
import lostFoundRoutes from '../routes/lostFoundRoutes.js';
import { requireLostFoundStaff } from '../middleware/lostFoundMiddleware.js';
import { getAvailableItem, listAvailableItems, registerItem } from '../controllers/lostItemController.js';
import { LOST_FOUND_WORKERS, cairoDay, retentionDeadline } from '../config/lostFound.js';

// Run with: npm run test:lost-found (database disabled by test/noDatabase.js)
// Lost & Found Hub (Sprint 3): staff registration (POST /items) and student discovery (GET /items, GET /items/:id).
// Models and sessions are mocked. The fake transaction only "commits" staged items when its callback succeeds, which
// checks our controller's use of the transaction; it cannot prove MongoDB's real rollback, concurrency or TTL behaviour.

const oid = () => new mongoose.Types.ObjectId();
const DAY = 86400000;
const pastDay = (days) => cairoDay(new Date(Date.now() - days * DAY));

// A chainable query mock: records its modifiers and resolves to result
function chain(result) {
  const query = { modifiers: {} };
  for (const name of ['sort', 'skip', 'limit', 'select', 'lean', 'populate']) {
    query[name] = (arg) => { query.modifiers[name] = arg; return query; };
  }
  query.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return query;
}
function fakeResponse() {
  return {
    statusCode: 200, body: undefined, sent: false,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; this.sent = true; return this; },
  };
}
async function call(handler, req) {
  const res = fakeResponse();
  await handler(req, res);
  return res;
}

function setup(t, { items = [], total = items.length, claims = [], term = null, item = null, failCreate = false } = {}) {
  const state = { find: [], count: [], findOne: [], claimFind: [], termFind: [], ensure: [], next: [], create: [], sessions: [],
    committed: [], staged: null, inTransaction: false };
  t.mock.method(LostItem, 'find', (filter) => { const query = chain(items); state.find.push({ filter, query }); return query; });
  t.mock.method(LostItem, 'countDocuments', async (filter) => { state.count.push(filter); return total; });
  t.mock.method(LostItem, 'findOne', (filter) => { state.findOne.push(filter); return chain(item); });
  t.mock.method(LostItemClaim, 'find', (filter) => { state.claimFind.push(filter); return chain(claims); });
  t.mock.method(AcademicTerm, 'findOne', (filter) => { state.termFind.push(filter); return chain(term); });
  const counters = new Map();
  t.mock.method(LostFoundCounter, 'ensureCounter', async (building) => { state.ensure.push({ building, inTransaction: state.inTransaction }); });
  t.mock.method(LostFoundCounter, 'nextInventoryReference', async (building, session) => {
    const seq = (counters.get(building) ?? 0) + 1; // atomic per document in MongoDB
    counters.set(building, seq);
    state.next.push({ building, session });
    return `${building}${seq}`;
  });
  t.mock.method(LostItem, 'create', async (docs, options) => {
    const doc = new LostItem(docs[0]);
    await doc.validate(); // the real schema checks every registered item
    state.create.push({ doc, options });
    state.staged.push(doc);
    if (failCreate) throw new Error('simulated write failure');
    return [doc];
  });
  t.mock.method(mongoose, 'startSession', async () => {
    const session = {
      ended: false,
      async withTransaction(work) {
        const staged = [];
        state.staged = staged;
        state.inTransaction = true;
        try {
          await work();
          state.committed.push(...staged); // simulated commit only after the callback succeeds
        } finally {
          state.inTransaction = false;
        }
      },
      async endSession() { this.ended = true; },
    };
    state.sessions.push(session);
    return session;
  });
  return state;
}

const WORKER_A = { _id: oid(), fullName: 'Hisham Fouad', role: 'staff', email: LOST_FOUND_WORKERS.A, isActive: true };
const STUDENT = { _id: oid(), fullName: 'Student One', role: 'normal_student', studentId: '61-2436', isActive: true };
const validBody = (overrides = {}) => ({
  name: 'Black backpack', category: 'BAGS', description: 'Black backpack with a laptop sleeve', roomBuilding: 'A',
  foundBuilding: 'C', locationDetails: '  Near room C3.201  ', dateFound: pastDay(3), ...overrides,
});
const register = (body, building = 'A') => ({ user: WORKER_A, lostFoundBuilding: building, body });
const browse = (query = {}) => ({ user: STUDENT, query });
const routeOf = (path, method) => lostFoundRoutes.stack.find((layer) => layer.route?.path === path && layer.route.methods[method]).route;
const STUDENT_ITEM_KEYS = ['id', 'name', 'category', 'categoryLabel', 'description', 'roomBuilding', 'foundBuilding',
  'locationDetails', 'dateFound', 'dateReceived', 'hasPendingClaims', 'myClaim'];

function runMiddleware(middleware, user) {
  const res = fakeResponse();
  let nextCalled = false;
  middleware({ user }, res, () => { nextCalled = true; });
  return { res, nextCalled };
}

// ---- Routes and security

test('registration is staff-only and both item reads are student-only', () => {
  const post = routeOf('/items', 'post');
  assert.equal(post.stack[0].handle, requireLostFoundStaff);
  assert.equal(post.stack.at(-1).handle, registerItem);
  const list = routeOf('/items', 'get');
  const detail = routeOf('/items/:id', 'get');
  assert.equal(list.stack.at(-1).handle, listAvailableItems);
  assert.equal(detail.stack.at(-1).handle, getAvailableItem);
  assert.equal(list.stack[0].handle, detail.stack[0].handle);
  for (const role of ['normal_student', 'advising_student']) {
    assert.equal(runMiddleware(list.stack[0].handle, { ...STUDENT, role }).nextCalled, true, role);
  }
});

test('students, coordinators, advisors, administrators and other staff cannot register; staff cannot browse as students', () => {
  const post = routeOf('/items', 'post');
  for (const user of [STUDENT, { role: 'coordinator', isActive: true, email: 'c@guc.edu.eg' }, { role: 'advisor', isActive: true, email: LOST_FOUND_WORKERS.A },
    { role: 'administrator', isActive: true, email: 'admin@guc.edu.eg' }, { role: 'staff', isActive: true, email: 'other.staff@guc.edu.eg' }]) {
    const { res, nextCalled } = runMiddleware(post.stack[0].handle, user);
    assert.equal(nextCalled, false, user.role);
    assert.equal(res.statusCode, 403);
  }
  const studentOnly = routeOf('/items', 'get').stack[0].handle;
  for (const user of [WORKER_A, { role: 'coordinator', isActive: true }]) {
    assert.equal(runMiddleware(studentOnly, user).res.statusCode, 403, user.role);
  }
});

// ---- Registration

test('registration returns 201 with server-set dates, the first reference and active-term metadata', async (t) => {
  const term = { _id: oid(), name: 'Winter 2026' };
  const state = setup(t, { term });
  const before = Date.now();
  const res = await call(registerItem, register(validBody()));
  const after = Date.now();
  assert.equal(res.statusCode, 201);
  const { item } = res.body;
  assert.equal(item.inventoryReference, 'A1');
  assert.equal(item.status, 'FOUND');
  assert.ok(item.dateReceived.getTime() >= before && item.dateReceived.getTime() <= after);
  assert.equal(item.retainUntil.getTime(), retentionDeadline(item.dateReceived).getTime());
  assert.deepEqual(item.academicTerm, { id: String(term._id), name: 'Winter 2026' });
  assert.equal(item.academicYear, '2026/2027');
  assert.deepEqual(item.registeredBy, { id: String(WORKER_A._id), fullName: 'Hisham Fouad' });
  assert.equal(item.locationDetails, 'Near room C3.201');
  assert.equal(item.categoryLabel, 'Bags');
  assert.equal(item.claimedBy, null);
  assert.equal(item.pendingClaimCount, 0);
  assert.deepEqual(state.termFind, [{ isActive: true, isArchived: { $ne: true } }]);
  assert.equal(state.committed.length, 1);
});

test('registration still works with no active term, leaving term metadata empty', async (t) => {
  setup(t, { term: null });
  const res = await call(registerItem, register(validBody({ dateFound: null, foundBuilding: null, locationDetails: '' })));
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.item.academicTerm, null);
  assert.equal(res.body.item.academicYear, null);
  assert.equal(res.body.item.dateFound, null);
  assert.equal(res.body.item.locationDetails, null);
});

test('clients cannot supply dates, deadline, status, reference, registering staff, term or claimant', async (t) => {
  const state = setup(t);
  const forbidden = { dateReceived: new Date().toISOString(), retainUntil: '2099-01-01', status: 'CLAIMED', inventoryReference: 'A99',
    registeredBy: String(oid()), academicTerm: String(oid()), claimedBy: String(oid()) };
  for (const [field, value] of Object.entries(forbidden)) {
    const res = await call(registerItem, register(validBody({ [field]: value })));
    assert.equal(res.statusCode, 400, field);
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal(state.termFind.length + state.ensure.length + state.next.length + state.create.length, 0);
});

test('a worker cannot register an item for another building', async (t) => {
  const state = setup(t);
  const res = await call(registerItem, register(validBody({ roomBuilding: 'B' }), 'A'));
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.code, 'WRONG_BUILDING');
  assert.equal(state.ensure.length + state.create.length, 0);
});

test('invalid fields, including a future or impossible dateFound, are rejected with 400', async (t) => {
  const state = setup(t);
  const invalid = [{ dateFound: cairoDay(new Date(Date.now() + 2 * DAY)) }, { dateFound: '2026-02-30' }, { name: '   ' },
    { description: undefined }, { category: 'PHONES' }, { roomBuilding: 'E' }, { name: 'n'.repeat(101) }];
  for (const overrides of invalid) {
    const res = await call(registerItem, register(validBody(overrides)));
    assert.equal(res.statusCode, 400, JSON.stringify(overrides));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal(state.create.length, 0);
});

test('the counter is ensured before the transaction; reference and save share its session; concurrent references differ', async (t) => {
  const state = setup(t);
  const responses = await Promise.all([1, 2, 3].map(() => call(registerItem, register(validBody()))));
  assert.deepEqual(responses.map((res) => res.body.item.inventoryReference).sort(), ['A1', 'A2', 'A3']);
  assert.ok(state.ensure.every((entry) => entry.building === 'A' && entry.inTransaction === false));
  for (const [index, session] of state.sessions.entries()) {
    assert.equal(state.next[index].session, session);
    assert.equal(state.create[index].options.session, session);
    assert.equal(session.ended, true);
  }
});

test('a failed save inside the transaction sends no response and commits nothing (simulated)', async (t) => {
  const state = setup(t, { failCreate: true });
  const res = fakeResponse();
  await assert.rejects(registerItem(register(validBody()), res), /simulated write failure/);
  assert.equal(res.sent, false);
  assert.equal(state.create.length, 1); // the item was staged inside the transaction ...
  assert.deepEqual(state.committed, []); // ... but never committed by the fake transaction
  assert.equal(state.sessions[0].ended, true);
  // In MongoDB the aborted transaction also rolls back the counter increment; the mock cannot prove that.
});

// ---- Discovery

test('listings always show only FOUND items within retention, newest first, paginated', async (t) => {
  const state = setup(t, { total: 42 });
  const before = Date.now();
  const res = await call(listAvailableItems, browse());
  const [{ filter, query }] = state.find;
  assert.equal(filter.status, 'FOUND');
  assert.ok(filter.retainUntil.$gt.getTime() >= before && filter.retainUntil.$gt.getTime() <= Date.now());
  assert.equal(state.count[0], filter);
  assert.deepEqual(query.modifiers.sort, { dateReceived: -1, _id: -1 });
  assert.equal(query.modifiers.skip, 0);
  assert.equal(query.modifiers.limit, 20);
  assert.deepEqual(res.body, { items: [], page: 1, limit: 20, total: 42 });

  await call(listAvailableItems, browse({ sort: 'oldest', page: '3', limit: '5' }));
  assert.deepEqual(state.find[1].query.modifiers.sort, { dateReceived: 1, _id: 1 });
  assert.equal(state.find[1].query.modifiers.skip, 10);
  assert.equal(state.find[1].query.modifiers.limit, 5);
});

test('search matches name, description and category labels literally; filters map to their fields', async (t) => {
  const state = setup(t);
  await call(listAvailableItems, browse({ search: 'keys' }));
  const keys = state.find[0].filter.$or;
  assert.equal(keys.length, 3);
  assert.ok(keys[0].name.test('Car KEYS') && keys[1].description.test('my keys'));
  assert.deepEqual(keys[2], { category: { $in: ['KEYS'] } });

  await call(listAvailableItems, browse({ search: 'id cards' }));
  assert.deepEqual(state.find[1].filter.$or[2], { category: { $in: ['ID_DOCUMENTS'] } });

  await call(listAvailableItems, browse({ search: 'a.b(' }));
  const literal = state.find[2].filter.$or;
  assert.equal(literal.length, 2);
  assert.equal(literal[0].name.test('a.b('), true);
  assert.equal(literal[0].name.test('axb('), false);

  await call(listAvailableItems, browse({ building: 'B', foundBuilding: 'C', category: 'BAGS' }));
  const { filter } = state.find[3];
  assert.equal(filter.roomBuilding, 'B');
  assert.equal(filter.foundBuilding, 'C');
  assert.equal(filter.category, 'BAGS');
  assert.equal(filter.status, 'FOUND');
});

test('dateLost keeps items found on or after that day, using the Cairo day received when dateFound is unknown', async (t) => {
  const state = setup(t);
  await call(listAvailableItems, browse({ dateLost: '2026-12-01' }));
  assert.deepEqual(state.find[0].filter.$expr, {
    $gte: [{ $ifNull: ['$dateFound', { $dateToString: { format: '%Y-%m-%d', date: '$dateReceived', timezone: 'Africa/Cairo' } }] }, '2026-12-01'],
  });
});

test('invalid or unknown query values return 400 INVALID_QUERY without querying', async (t) => {
  const state = setup(t);
  for (const query of [{ unknown: 'x' }, { category: ['BAGS', 'KEYS'] }, { limit: '101' }, { limit: '0' }, { page: '1.5' },
    { dateLost: '2026-13-01' }, { status: 'CLAIMED' }, { sort: 'price' }, { building: 'E' }]) {
    const res = await call(listAvailableItems, browse(query));
    assert.equal(res.statusCode, 400, JSON.stringify(query));
    assert.equal(res.body.code, 'INVALID_QUERY');
  }
  assert.equal(state.find.length + state.count.length, 0);
});

test('student responses never expose references, staff or claimants; pending and own claims are reported', async (t) => {
  const [first, second] = [oid(), oid()];
  const privateFields = { inventoryReference: 'A7', registeredBy: oid(), retainUntil: new Date(Date.now() + DAY), status: 'FOUND',
    academicTerm: oid(), termName: 'Winter 2026', academicYear: '2026/2027' };
  const items = [
    { _id: first, name: 'Phone', category: 'ELECTRONICS', description: 'Blue phone', roomBuilding: 'A', dateReceived: new Date(), ...privateFields },
    { _id: second, name: 'Keys', category: 'KEYS', description: 'Two keys', roomBuilding: 'A', dateReceived: new Date(), ...privateFields },
  ];
  const myClaim = { _id: oid(), item: second, student: STUDENT._id, status: 'REJECTED', createdAt: new Date() };
  const claims = [{ _id: oid(), item: first, student: oid(), status: 'PENDING', createdAt: new Date() }, myClaim];
  const state = setup(t, { items, claims });
  const res = await call(listAvailableItems, browse());
  for (const item of res.body.items) assert.deepEqual(Object.keys(item), STUDENT_ITEM_KEYS);
  assert.equal(res.body.items[0].hasPendingClaims, true);
  assert.equal(res.body.items[0].myClaim, null);
  assert.equal(res.body.items[1].hasPendingClaims, false);
  assert.deepEqual(res.body.items[1].myClaim, { id: String(myClaim._id), status: 'REJECTED', requestedAt: myClaim.createdAt });
  const [claimFilter] = state.claimFind;
  assert.deepEqual(claimFilter.item.$in, [first, second]);
  assert.ok(claimFilter.retainUntil.$gt instanceof Date);
  assert.deepEqual(claimFilter.$or, [{ status: 'PENDING' }, { student: STUDENT._id }]);
});

test('item detail: 400 for a malformed id, 404 unless the item is FOUND and within retention', async (t) => {
  const state = setup(t);
  const malformed = await call(getAvailableItem, { user: STUDENT, params: { id: 'abc' } });
  assert.equal(malformed.statusCode, 400);
  assert.equal(malformed.body.code, 'INVALID_ID');
  assert.equal(state.findOne.length, 0);

  const id = String(oid());
  const missing = await call(getAvailableItem, { user: STUDENT, params: { id } }); // missing, claimed or past retention
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.body.code, 'ITEM_NOT_FOUND');
  const [filter] = state.findOne;
  assert.equal(filter._id, id);
  assert.equal(filter.status, 'FOUND');
  assert.ok(filter.retainUntil.$gt instanceof Date);
});

test('item detail returns the student view of an available item', async (t) => {
  const item = { _id: oid(), name: 'Umbrella', category: 'ACCESSORIES', description: 'Red umbrella', roomBuilding: 'D',
    dateReceived: new Date(), inventoryReference: 'D3', registeredBy: oid(), status: 'FOUND', retainUntil: new Date(Date.now() + DAY) };
  setup(t, { item });
  const res = await call(getAvailableItem, { user: STUDENT, params: { id: String(item._id) } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body.item), STUDENT_ITEM_KEYS);
  assert.equal(res.body.item.categoryLabel, 'Accessories');
  assert.equal(res.body.item.myClaim, null);
});

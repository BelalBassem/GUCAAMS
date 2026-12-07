import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import LostItem from '../models/lostItemModel.js';
import LostItemClaim from '../models/lostItemClaimModel.js';
import User from '../models/userModel.js';
import lostFoundRoutes from '../routes/lostFoundRoutes.js';
import { requireLostFoundStaff, requireLostFoundViewer } from '../middleware/lostFoundMiddleware.js';
import { acceptClaim, listMyClaims, listStaffClaims, rejectClaim, submitClaim } from '../controllers/lostItemClaimController.js';
import { LOST_FOUND_WORKERS } from '../config/lostFound.js';

// Run with: npm run test:lost-found (database disabled by test/noDatabase.js)
// Lost & Found Hub (Sprint 3): student claims and staff decisions. Models run against a small in-memory store that
// applies the filters our controller sends. The fake transaction undoes its own writes when its callback throws
// (simulated abort) and interleaves concurrent requests at each await. This checks the controller's conditions and
// ordering; it cannot prove MongoDB's real rollback, write-conflict retries, unique indexes or TTL deletion.

const oid = () => new mongoose.Types.ObjectId();
const DAY = 86400000;
const FUTURE = new Date(Date.now() + 365 * DAY);
const PAST = new Date(Date.now() - DAY);
const same = (a, b) => String(a) === String(b);

// ---- In-memory store
function matches(doc, filter) {
  return Object.entries(filter).every(([key, condition]) => {
    const value = doc[key];
    if (condition && typeof condition === 'object' && !(condition instanceof mongoose.Types.ObjectId) && !(condition instanceof Date)) {
      if ('$gt' in condition) return value > condition.$gt;
      if ('$ne' in condition) return !same(value, condition.$ne);
      if ('$in' in condition) return condition.$in.some((entry) => same(entry, value));
      return false; // $or and others are only inspected, never evaluated
    }
    return same(value, condition);
  });
}
function chain(resolve) {
  const query = { modifiers: {}, populates: [] };
  for (const name of ['sort', 'skip', 'limit', 'select', 'lean', 'session']) {
    query[name] = (arg) => { query.modifiers[name] = arg; return query; };
  }
  query.populate = (path) => { query.populates.push(path); return query; };
  query.then = (onResolve, onReject) => Promise.resolve().then(() => resolve(query)).then(onResolve, onReject);
  return query;
}

function setup(t, { items = [], claims = [], users = [] } = {}) {
  const state = { items, claims, users, sessions: [], writes: [], reads: [], commits: 0, aborts: 0, hooks: {} };
  const byId = (list, id) => list.find((doc) => same(doc._id, id)) ?? null;
  const populate = (claim, paths) => {
    const copy = { ...claim };
    if (paths.includes('student')) copy.student = byId(users, claim.student) ?? claim.student;
    if (paths.includes('item')) copy.item = byId(items, claim.item) ?? claim.item;
    if (paths.includes('decidedBy') && claim.decidedBy) copy.decidedBy = byId(users, claim.decidedBy) ?? claim.decidedBy;
    return copy;
  };
  // $set on the first (or every) match, with an undo for the session's transaction
  const apply = (model, list, filter, update, options, many) => {
    const targets = many ? list.filter((doc) => matches(doc, filter)) : list.filter((doc) => matches(doc, filter)).slice(0, 1);
    for (const doc of targets) {
      const before = { ...doc };
      Object.assign(doc, update.$set);
      options?.session?.undo.push(() => { for (const key of Object.keys(doc)) delete doc[key]; Object.assign(doc, before); });
    }
    state.writes.push({ model, filter, update, session: options?.session ?? null, count: targets.length });
    return targets;
  };

  t.mock.method(LostItem, 'findOne', (filter) => chain(() => { state.reads.push({ model: 'LostItem', filter }); const doc = items.find((d) => matches(d, filter)); return doc ? { ...doc } : null; }));
  t.mock.method(LostItem, 'find', (filter) => chain(() => { state.reads.push({ model: 'LostItem', filter }); return []; }));
  t.mock.method(LostItem, 'updateOne', async (filter, update, options) => {
    state.hooks.itemUpdate?.();
    const [doc] = apply('LostItem', items, filter, update, options, false);
    return { matchedCount: doc ? 1 : 0, modifiedCount: doc ? 1 : 0 };
  });
  t.mock.method(LostItem, 'findOneAndUpdate', async (filter, update, options) => {
    state.hooks.itemUpdate?.();
    const [doc] = apply('LostItem', items, filter, update, options, false);
    if (!doc) return null;
    // A minimal Mongoose document: populate() swaps ids for users and returns the document itself
    const view = { ...doc };
    const result = {
      toObject: () => ({ ...view }),
      async populate(paths) {
        for (const { path } of paths) view[path] = byId(users, view[path]) ?? view[path];
        return result;
      },
    };
    return result;
  });
  t.mock.method(LostItemClaim, 'findOne', (filter) => chain((query) => {
    const doc = claims.find((d) => matches(d, filter));
    return doc ? populate(doc, query.populates) : null;
  }));
  t.mock.method(LostItemClaim, 'find', (filter) => chain((query) => {
    state.reads.push({ model: 'LostItemClaim', filter });
    return claims.filter((d) => matches(d, filter)).map((d) => populate(d, query.populates));
  }));
  t.mock.method(LostItemClaim, 'countDocuments', async (filter) => claims.filter((d) => matches(d, filter)).length);
  t.mock.method(LostItemClaim, 'create', async ([values], options) => {
    const doc = new LostItemClaim(values);
    await doc.validate();
    // Emulates the partial unique index one_pending_claim_per_student_item
    if (claims.some((c) => same(c.item, doc.item) && same(c.student, doc.student) && c.status === 'PENDING')) {
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    }
    const stored = { ...doc.toObject(), createdAt: new Date() };
    claims.push(stored);
    options.session.undo.push(() => claims.splice(claims.indexOf(stored), 1));
    state.writes.push({ model: 'LostItemClaim', op: 'create', session: options.session });
    return [{ ...stored, toObject: () => ({ ...stored }) }];
  });
  t.mock.method(LostItemClaim, 'updateOne', async (filter, update, options) => {
    state.hooks.claimUpdate?.();
    const [doc] = apply('LostItemClaim', claims, filter, update, options, false);
    return { matchedCount: doc ? 1 : 0, modifiedCount: doc ? 1 : 0 };
  });
  t.mock.method(LostItemClaim, 'updateMany', async (filter, update, options) => {
    const docs = apply('LostItemClaim', claims, filter, update, options, true);
    return { matchedCount: docs.length, modifiedCount: docs.length };
  });
  t.mock.method(User, 'find', (filter) => chain(() => { state.reads.push({ model: 'User', filter }); return []; }));
  t.mock.method(mongoose, 'startSession', async () => {
    const session = {
      undo: [], ended: false,
      async withTransaction(work) {
        session.undo = [];
        try {
          await work();
          state.commits += 1;
        } catch (error) {
          for (const undo of session.undo.reverse()) undo(); // simulated abort
          state.aborts += 1;
          throw error;
        }
      },
      async endSession() { session.ended = true; },
    };
    state.sessions.push(session);
    return session;
  });
  return state;
}

// ---- Fixtures
const WORKER_A = { _id: oid(), fullName: 'Hisham Fouad', email: LOST_FOUND_WORKERS.A, role: 'staff', isActive: true };
const COORDINATOR = { _id: oid(), fullName: 'Coordinator', email: 'coordinator@guc.edu.eg', role: 'coordinator', isActive: true };
const student = (n, studentId) => ({ _id: oid(), fullName: `Student ${n}`, email: `student${n}@student.guc.edu.eg`, role: 'normal_student', studentId, isActive: true });

function world() {
  const s1 = student(1, '61-2436');
  const s2 = student(2, '58-12345');
  const item = { _id: oid(), name: 'Black backpack', category: 'BAGS', description: 'Black backpack with a laptop sleeve', roomBuilding: 'A',
    status: 'FOUND', inventoryReference: 'A1', registeredBy: WORKER_A._id, dateReceived: new Date(), retainUntil: FUTURE };
  const pending = (s, overrides = {}) => ({ _id: oid(), item: item._id, student: s._id, studentId: s.studentId, building: 'A',
    retainUntil: FUTURE, status: 'PENDING', resolution: null, decidedBy: null, decidedAt: null, decisionNote: null, createdAt: new Date(), ...overrides });
  const claim1 = pending(s1);
  const claim2 = pending(s2);
  return { s1, s2, item, claim1, claim2, pending, users: [s1, s2, WORKER_A, COORDINATOR] };
}

function fakeResponse() {
  return {
    statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}
async function call(handler, req) {
  const res = fakeResponse();
  await handler({ params: {}, query: {}, body: {}, ...req }, res);
  return res;
}
const decide = (handler, claim, body = {}, user = WORKER_A, building = 'A') => call(handler, { user, lostFoundBuilding: building, params: { id: String(claim._id) }, body });
const routeOf = (path, method) => lostFoundRoutes.stack.find((layer) => layer.route?.path === path && layer.route.methods[method]).route;
const runMiddleware = (middleware, user) => {
  const res = fakeResponse();
  let nextCalled = false;
  middleware({ user }, res, () => { nextCalled = true; });
  return { res, nextCalled };
};

// ---- Permissions

test('claims are student-only; staff queues are worker/Coordinator reads; only the building worker decides', () => {
  const studentCheck = routeOf('/items/:id/claims', 'post').stack[0].handle;
  assert.equal(routeOf('/items/:id/claims', 'post').stack.at(-1).handle, submitClaim);
  assert.equal(routeOf('/claims/me', 'get').stack[0].handle, studentCheck);
  assert.equal(runMiddleware(studentCheck, world().s1).nextCalled, true);
  for (const user of [WORKER_A, COORDINATOR]) assert.equal(runMiddleware(studentCheck, user).res.statusCode, 403);

  const queue = routeOf('/staff/claims', 'get');
  assert.equal(queue.stack[0].handle, requireLostFoundViewer);
  assert.equal(queue.stack.at(-1).handle, listStaffClaims);
  for (const [path, handler] of [['/staff/claims/:id/accept', acceptClaim], ['/staff/claims/:id/reject', rejectClaim]]) {
    const route = routeOf(path, 'post');
    assert.equal(route.stack[0].handle, requireLostFoundStaff, path);
    assert.equal(route.stack.at(-1).handle, handler);
    const { res, nextCalled } = runMiddleware(route.stack[0].handle, COORDINATOR);
    assert.equal(nextCalled, false);
    assert.equal(res.body.code, 'NOT_LOST_FOUND_STAFF');
  }
});

// ---- Submission

test('a student claim copies building and deadline from the item and the student ID from the account, in one transaction', async (t) => {
  const { s1, item, users } = world();
  const state = setup(t, { items: [item], users });
  const res = await call(submitClaim, { user: s1, params: { id: String(item._id) } });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(Object.keys(res.body.claim), ['id', 'status', 'requestedAt', 'decidedAt', 'decisionNote', 'resolution', 'item']);
  assert.equal(res.body.claim.resolution, null);
  assert.equal(res.body.claim.status, 'PENDING');
  assert.deepEqual(res.body.claim.item, { id: String(item._id), name: 'Black backpack', category: 'BAGS', categoryLabel: 'Bags', roomBuilding: 'A' });
  const [stored] = state.claims;
  assert.ok(same(stored.student, s1._id));
  assert.equal(stored.studentId, '61-2436');
  assert.equal(stored.building, 'A');
  assert.equal(stored.retainUntil.getTime(), item.retainUntil.getTime());
  const [touch, insert] = state.writes;
  assert.equal(touch.filter.status, 'FOUND');
  assert.ok(touch.filter.retainUntil.$gt instanceof Date);
  assert.equal(touch.session, state.sessions[0]);
  assert.equal(insert.session, state.sessions[0]);
  assert.equal(state.commits, 1);
});

test('claims need a valid account student ID and an empty body; client identities are never accepted', async (t) => {
  const { s1, item, users } = world();
  const state = setup(t, { items: [item], users });
  for (const studentId of [undefined, null, '', '612436']) {
    const res = await call(submitClaim, { user: { ...s1, studentId }, params: { id: String(item._id) } });
    assert.equal(res.statusCode, 409, String(studentId));
    assert.equal(res.body.code, 'STUDENT_ID_MISSING');
  }
  for (const body of [{ studentId: '61-2436' }, { building: 'B' }, { student: String(oid()) }]) {
    const res = await call(submitClaim, { user: s1, params: { id: String(item._id) }, body });
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal(state.sessions.length, 0);
  assert.deepEqual(state.claims, []);
});

test('missing or expired items are 404; claimed items, including one claimed during submission, are 409 and nothing is kept', async (t) => {
  const { s1, item, users } = world();
  const expired = { ...item, _id: oid(), retainUntil: PAST };
  const claimed = { ...item, _id: oid(), status: 'CLAIMED' };
  const state = setup(t, { items: [item, expired, claimed], users });
  for (const id of [String(oid()), String(expired._id)]) {
    const res = await call(submitClaim, { user: s1, params: { id } });
    assert.equal(res.statusCode, 404);
    assert.equal(res.body.code, 'ITEM_NOT_FOUND');
  }
  assert.ok(state.reads.every((read) => read.filter.retainUntil.$gt instanceof Date));
  const res = await call(submitClaim, { user: s1, params: { id: String(claimed._id) } });
  assert.equal(res.body.code, 'ITEM_NOT_AVAILABLE');

  state.hooks.itemUpdate = () => { item.status = 'CLAIMED'; }; // a worker accepts another claim at this moment
  const raced = await call(submitClaim, { user: s1, params: { id: String(item._id) } });
  assert.equal(raced.statusCode, 409);
  assert.equal(raced.body.code, 'ITEM_NOT_AVAILABLE');
  assert.deepEqual(state.claims, []);
  assert.equal(state.aborts, 1);
});

test('a second pending claim on the same item is 409; resubmitting after rejection is allowed', async (t) => {
  const { s1, item, claim1, users } = world();
  const state = setup(t, { items: [item], claims: [claim1], users });
  const duplicate = await call(submitClaim, { user: s1, params: { id: String(item._id) } });
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.body.code, 'CLAIM_ALREADY_PENDING');
  assert.equal(state.claims.length, 1);

  Object.assign(claim1, { status: 'REJECTED', resolution: 'STAFF_DECISION', decidedBy: WORKER_A._id, decidedAt: new Date() });
  const again = await call(submitClaim, { user: s1, params: { id: String(item._id) } });
  assert.equal(again.statusCode, 201);
  assert.equal(state.claims.filter((c) => same(c.student, s1._id)).length, 2);
});

// ---- Lists

test('My Claims lists only my own claims within retention, with an optional status filter', async (t) => {
  const { s1, item, claim1, claim2, pending, users } = world();
  const rejected = pending(s1, { status: 'REJECTED', resolution: 'STAFF_DECISION', decidedBy: WORKER_A._id, decidedAt: new Date(), decisionNote: 'No match' });
  const outbid = pending(s1, { status: 'REJECTED', resolution: 'ITEM_CLAIMED_BY_ANOTHER', decidedBy: WORKER_A._id, decidedAt: new Date() });
  const expired = pending(s1, { retainUntil: PAST });
  setup(t, { items: [item], claims: [claim1, claim2, rejected, outbid, expired], users });
  const all = await call(listMyClaims, { user: s1 });
  assert.equal(all.body.total, 3);
  assert.deepEqual(all.body.claims.map((c) => c.id).sort(), [String(claim1._id), String(rejected._id), String(outbid._id)].sort());
  assert.equal(all.body.claims.find((c) => c.id === String(rejected._id)).decisionNote, 'No match');
  const byId = Object.fromEntries(all.body.claims.map((c) => [c.id, c]));
  assert.equal(byId[String(claim1._id)].resolution, null);
  assert.equal(byId[String(rejected._id)].resolution, 'STAFF_DECISION');
  assert.equal(byId[String(outbid._id)].resolution, 'ITEM_CLAIMED_BY_ANOTHER');
  for (const claim of all.body.claims) assert.equal('decidedBy' in claim, false);
  const onlyRejected = await call(listMyClaims, { user: s1, query: { status: 'REJECTED' } });
  assert.equal(onlyRejected.body.total, 2);
  const bad = await call(listMyClaims, { user: s1, query: { status: 'EXPIRED' } });
  assert.equal(bad.body.code, 'INVALID_QUERY');
});

test('staff queues: a worker sees their building, a Coordinator all four; PENDING by default; retention always applied', async (t) => {
  const { item, claim1, claim2, pending, s1, users } = world();
  const inB = pending(s1, { building: 'B', item: oid() });
  const accepted = pending(s1, { status: 'ACCEPTED', resolution: 'STAFF_DECISION', decidedBy: WORKER_A._id, decidedAt: new Date() });
  const expired = pending(s1, { retainUntil: PAST });
  setup(t, { items: [item], claims: [claim1, claim2, inB, accepted, expired], users });
  const worker = (query) => call(listStaffClaims, { user: WORKER_A, lostFoundBuildings: ['A'], query });
  const coordinator = (query) => call(listStaffClaims, { user: COORDINATOR, lostFoundBuildings: ['A', 'B', 'C', 'D'], query });

  const own = await worker({});
  assert.equal(own.body.total, 2);
  const first = own.body.claims[0];
  assert.deepEqual(Object.keys(first), ['id', 'status', 'building', 'requestedAt', 'student', 'item', 'decidedBy', 'decidedAt', 'decisionNote', 'resolution']);
  assert.equal(first.item.inventoryReference, 'A1');
  assert.ok(first.student.email && first.student.studentId);
  assert.equal((await worker({ status: 'ACCEPTED' })).body.total, 1);
  assert.equal((await coordinator({})).body.total, 3);
  assert.equal((await coordinator({ building: 'B' })).body.total, 1);
  const other = await worker({ building: 'B' });
  assert.equal(other.statusCode, 403);
  assert.equal(other.body.code, 'WRONG_BUILDING');
  assert.equal((await worker({ status: 'EXPIRED' })).body.code, 'INVALID_QUERY');
});

test('staff search covers student ID, student name, item name and reference within the viewable buildings', async (t) => {
  const state = setup(t, world());
  await call(listStaffClaims, { user: WORKER_A, lostFoundBuildings: ['A'], query: { search: 'a1' } });
  const claimQuery = state.reads.find((read) => read.model === 'LostItemClaim').filter;
  assert.deepEqual(claimQuery.building, { $in: ['A'] });
  const [byStudentId, byStudent, byItem] = claimQuery.$or;
  assert.ok(byStudentId.studentId.test('61-A1'));
  assert.deepEqual(byStudent, { student: { $in: [] } });
  assert.deepEqual(byItem, { item: { $in: [] } });
  const userQuery = state.reads.find((read) => read.model === 'User').filter;
  assert.ok(userQuery.fullName.test('Ahmed A1'));
  const itemQuery = state.reads.find((read) => read.model === 'LostItem').filter;
  assert.deepEqual(itemQuery.roomBuilding, { $in: ['A'] });
  assert.ok(itemQuery.retainUntil.$gt instanceof Date);
  assert.ok(itemQuery.$or[1].inventoryReference.test('A1'));
});

// ---- Acceptance

test('accepting claims the item for the stored student, accepts the claim and rejects the others, all in one transaction', async (t) => {
  const { item, claim1, claim2, pending, s1, s2, users } = world();
  const otherItem = pending(s2, { item: oid() });
  const state = setup(t, { items: [item], claims: [claim1, claim2, otherItem], users });
  const res = await decide(acceptClaim, claim1, { note: '  Verified student card  ' });
  assert.equal(res.statusCode, 200);

  assert.equal(res.body.claim.status, 'ACCEPTED');
  assert.equal(res.body.claim.decisionNote, 'Verified student card');
  assert.deepEqual(res.body.claim.decidedBy, { id: String(WORKER_A._id), fullName: 'Hisham Fouad' });
  assert.equal(res.body.item.status, 'CLAIMED');
  assert.deepEqual(res.body.item.claimedBy, { id: String(s1._id), fullName: 'Student 1', studentId: '61-2436' });
  assert.deepEqual(res.body.item.handedOverBy, { id: String(WORKER_A._id), fullName: 'Hisham Fouad' });
  assert.deepEqual(res.body.item.registeredBy, { id: String(WORKER_A._id), fullName: 'Hisham Fouad' });
  assert.ok(res.body.item.collectedAt instanceof Date);
  assert.deepEqual(res.body.resolvedClaims, [{ id: String(claim2._id), status: 'REJECTED', resolution: 'ITEM_CLAIMED_BY_ANOTHER' }]);

  // Stored state satisfies the real model invariants
  await new LostItem(item).validate();
  await new LostItemClaim(claim1).validate();
  await new LostItemClaim(claim2).validate();
  assert.equal(claim2.resolution, 'ITEM_CLAIMED_BY_ANOTHER');
  assert.ok(same(claim2.decidedBy, WORKER_A._id));
  assert.equal(otherItem.status, 'PENDING');

  const [itemWrite, claimWrite, othersWrite] = state.writes;
  assert.deepEqual([itemWrite.filter.status, itemWrite.filter.roomBuilding], ['FOUND', 'A']);
  assert.ok(itemWrite.filter.retainUntil.$gt instanceof Date);
  assert.deepEqual([claimWrite.filter.status, claimWrite.filter.building], ['PENDING', 'A']);
  assert.ok(claimWrite.filter.retainUntil.$gt instanceof Date);
  assert.equal(othersWrite.filter.status, 'PENDING');
  for (const write of state.writes) assert.equal(write.session, state.sessions[0]);
  assert.equal(state.commits, 1);
});

test('decisions are refused before any transaction for another building, decided, missing or expired claims and invalid input', async (t) => {
  const { item, claim1, pending, s1, users } = world();
  const inB = pending(s1, { building: 'B' });
  const decided = pending(s1, { status: 'ACCEPTED', resolution: 'STAFF_DECISION', decidedBy: WORKER_A._id, decidedAt: new Date() });
  const expired = pending(s1, { retainUntil: PAST });
  const state = setup(t, { items: [item], claims: [claim1, inB, decided, expired], users });
  for (const handler of [acceptClaim, rejectClaim]) {
    assert.equal((await decide(handler, inB)).body.code, 'WRONG_BUILDING');
    assert.equal((await decide(handler, decided)).body.code, 'CLAIM_NOT_PENDING');
    assert.equal((await decide(handler, expired)).body.code, 'CLAIM_NOT_FOUND');
    assert.equal((await decide(handler, { _id: oid() })).body.code, 'CLAIM_NOT_FOUND');
    assert.equal((await decide(handler, { _id: 'abc' })).body.code, 'INVALID_ID');
    assert.equal((await decide(handler, claim1, { note: 'n'.repeat(501) })).body.code, 'INVALID_REQUEST');
    assert.equal((await decide(handler, claim1, { studentId: '99-9999' })).body.code, 'INVALID_REQUEST');
  }
  assert.equal(state.sessions.length, 0);
  assert.equal(state.writes.length, 0);
  assert.equal(claim1.status, 'PENDING');
});

test('accepting when the item is no longer FOUND or past retention is 409 and changes nothing', async (t) => {
  const { item, claim1, claim2, users } = world();
  const state = setup(t, { items: [item], claims: [claim1, claim2], users });
  item.status = 'CLAIMED';
  assert.equal((await decide(acceptClaim, claim1)).body.code, 'ITEM_NOT_AVAILABLE');
  item.status = 'FOUND';
  item.retainUntil = PAST;
  assert.equal((await decide(acceptClaim, claim1)).body.code, 'ITEM_RETENTION_ENDED');
  assert.equal(state.commits, 0);
  assert.equal(state.aborts, 2);
  assert.deepEqual([claim1.status, claim2.status], ['PENDING', 'PENDING']);
});

test('a claim decided or expiring during acceptance aborts the transaction and undoes the item update (simulated)', async (t) => {
  const { item, claim1, claim2, users } = world();
  const state = setup(t, { items: [item], claims: [claim1, claim2], users });
  state.hooks.claimUpdate = () => Object.assign(claim1, { status: 'REJECTED', resolution: 'STAFF_DECISION', decidedBy: WORKER_A._id, decidedAt: new Date() });
  const decidedMeanwhile = await decide(acceptClaim, claim1);
  assert.equal(decidedMeanwhile.statusCode, 409);
  assert.equal(decidedMeanwhile.body.code, 'CLAIM_NOT_PENDING');
  assert.equal(item.status, 'FOUND');
  assert.equal(item.claimedBy, undefined);
  assert.equal(claim2.status, 'PENDING');

  state.hooks.claimUpdate = () => { claim2.retainUntil = PAST; };
  const expiredMeanwhile = await decide(acceptClaim, claim2);
  assert.equal(expiredMeanwhile.body.code, 'ITEM_RETENTION_ENDED');
  assert.equal(item.status, 'FOUND');
  assert.equal(state.commits, 0);
  // MongoDB's real abort guarantees the same; the mock only replays its recorded undo steps
});

test('two workers racing to accept different claims on one item: exactly one succeeds, the other gets 409', async (t) => {
  const { item, claim1, claim2, users } = world();
  setup(t, { items: [item], claims: [claim1, claim2], users });
  const results = await Promise.all([decide(acceptClaim, claim1), decide(acceptClaim, claim2)]);
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 409]);
  const loser = results.find((res) => res.statusCode === 409);
  assert.equal(loser.body.code, 'ITEM_NOT_AVAILABLE');
  const winner = [claim1, claim2].find((claim) => claim.status === 'ACCEPTED');
  const other = [claim1, claim2].find((claim) => claim !== winner);
  assert.ok(same(item.acceptedClaim, winner._id));
  assert.equal(other.status, 'REJECTED');
  assert.equal(other.resolution, 'ITEM_CLAIMED_BY_ANOTHER');
});

// ---- Rejection

test('rejecting records a staff decision with a trimmed note; concurrent decisions and expiry are 409', async (t) => {
  const { item, claim1, claim2, users } = world();
  const state = setup(t, { items: [item], claims: [claim1, claim2], users });
  const res = await decide(rejectClaim, claim1, { note: '  Description did not match  ' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.claim.status, 'REJECTED');
  assert.equal(res.body.claim.resolution, 'STAFF_DECISION');
  assert.equal(res.body.claim.decisionNote, 'Description did not match');
  await new LostItemClaim(claim1).validate();
  assert.equal(item.status, 'FOUND');
  const [write] = state.writes;
  assert.deepEqual([write.filter.status, write.filter.building], ['PENDING', 'A']);
  assert.ok(write.filter.retainUntil.$gt instanceof Date);

  state.hooks.claimUpdate = () => Object.assign(claim2, { status: 'ACCEPTED' });
  assert.equal((await decide(rejectClaim, claim2)).body.code, 'CLAIM_NOT_PENDING');
  Object.assign(claim2, { status: 'PENDING' });
  state.hooks.claimUpdate = () => { claim2.retainUntil = PAST; };
  assert.equal((await decide(rejectClaim, claim2)).body.code, 'ITEM_RETENTION_ENDED');
});

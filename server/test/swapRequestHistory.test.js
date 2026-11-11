import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import SwapRequest, { SWAP_CLOSE_REASON_MESSAGES } from '../models/swapRequestModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import User, { ROLES } from '../models/userModel.js';
import { CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { getMySwapRequests } from '../controllers/swapRequestController.js';
import { staleReason } from '../controllers/swapRequestService.js';
import swapRequestRoutes from '../routes/swapRequestRoutes.js';

// Captured before any mock: the real query hooks check every swap request update the service makes.
const realSwapUpdateOne = SwapRequest.updateOne.bind(SwapRequest);

const oid = (number) => new mongoose.Types.ObjectId(number.toString(16).padStart(24, '0'));
const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);
const pref = (groupNumber, tutorialNumber = null) => ({ groupNumber, tutorialNumber });
const day = (iso) => new Date(`${iso}T00:00:00.000Z`);

const TERM_ID = oid(7);
const OLD_TERM_ID = oid(70);
const MAJOR_ID = oid(6);
const STUDENT = oid(8);
const STUDENT_SCHEDULE = oid(40);
const OTHER = oid(9);
const THIRD = oid(10);
// The active window is in the past, so only the receipt time decides.
const OPEN_AT = day('2020-01-01');
const CLOSE_AT = day('2020-01-15');
const RECEIVED = day('2020-01-10');

// Supports equality, $in, $ne, top-level $or and dotted paths.
const valueAt = (row, path) => path.split('.').reduce((value, key) =>
  (Array.isArray(value) ? value.map((entry) => entry?.[key]) : value?.[key]), row);
function matchValue(actual, expected) {
  if (expected && typeof expected === 'object' && '$in' in expected) return expected.$in.some((value) => matchValue(actual, value));
  if (expected && typeof expected === 'object' && '$ne' in expected) return !matchValue(actual, expected.$ne);
  if (Array.isArray(actual)) return actual.some((value) => same(value, expected));
  return same(actual, expected);
}
const matches = (row, filter = {}) => Object.entries(filter).every(([path, expected]) =>
  (path === '$or' ? expected.some((part) => matches(row, part)) : matchValue(valueAt(row, path), expected)));

// Chainable, awaitable stand-in for a Mongoose query.
function query(resolve) {
  return {
    select() { return this; },
    sort() { return this; },
    session() { return this; },
    lean() { return this; },
    then(onFulfilled, onRejected) { return Promise.resolve().then(() => resolve(this)).then(onFulfilled, onRejected); },
  };
}

// Plain-object copy that keeps ObjectIds and Dates, so query results never alias stored rows.
const copy = (value) => (Array.isArray(value) ? value.map(copy)
  : value && typeof value === 'object' && value.constructor === Object
    ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)])) : value);

let nextId = 100;
function swapRequest(overrides = {}) {
  return { _id: oid(nextId++), student: STUDENT, academicTerm: TERM_ID, major: MAJOR_ID, semesterNumber: 1,
    originalAssignment: { studentSchedule: STUDENT_SCHEDULE, groupNumber: 1, tutorialNumber: 1 },
    courseCodes: ['CSEN 101'], preferences: [pref(2, 1), pref(3, 1)], status: 'OPEN', submittedAt: day('2020-01-02'),
    lastEditedAt: null, closedAt: null, closeReason: null, completion: null, __v: 0, ...overrides };
}
const completion = (completedBy, groupNumber, tutorialNumber) => ({ completedBy, requesterNewAssignment: { groupNumber, tutorialNumber } });

function fixture(t, { requests = [] } = {}) {
  const state = {
    terms: [
      { _id: TERM_ID, name: 'Winter 2019', isActive: true, isArchived: false, scheduleSwapStart: OPEN_AT, scheduleSwapEnd: CLOSE_AT },
      { _id: OLD_TERM_ID, name: 'Spring 2019', isActive: false, isArchived: false, scheduleSwapStart: day('2019-03-01'), scheduleSwapEnd: day('2019-03-15') },
    ],
    assignments: [{ _id: STUDENT_SCHEDULE, student: STUDENT, academicTerm: TERM_ID, major: MAJOR_ID, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 }],
    requests,
    duplicateRows: false, // the history query returns every row twice
    leakRows: false, // the history query also returns other students' rows
    onTransaction: null, // a concurrent commit just before the transaction starts
    beforeUpdate: null, // a concurrent commit between the read and the conditional update
    forceZeroMatch: false,
  };
  const first = (key) => (filter) => query(() => copy(state[key].find((row) => matches(row, filter)) ?? null));
  t.mock.method(AcademicTerm, 'findOne', first('terms'));
  t.mock.method(AcademicTerm, 'find', (filter) => query(() => state.terms.filter((row) => matches(row, filter)).map(copy)));
  t.mock.method(StudentSchedule, 'findOne', first('assignments'));
  t.mock.method(SwapRequest, 'find', (filter) => query(() => {
    const rows = (state.leakRows && filter.$or ? state.requests : state.requests.filter((row) => matches(row, filter))).map(copy);
    return state.duplicateRows && filter.$or ? [...rows, ...rows.map(copy)] : rows;
  }));
  t.mock.method(SwapRequest, 'findOne', first('requests'));
  t.mock.method(SwapRequest, 'init', async () => SwapRequest);

  const session = {
    withTransaction: t.mock.fn(async (work, options) => {
      assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      await state.onTransaction?.();
      // An aborted transaction leaves no writes behind.
      const snapshot = state.requests.map(copy);
      try {
        return await work();
      } catch (error) {
        state.requests.splice(0, state.requests.length, ...snapshot);
        throw error;
      }
    }),
    endSession: t.mock.fn(async () => {}),
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => OfferingTermLock);
  const locks = t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  const updates = t.mock.method(SwapRequest, 'updateOne', async (filter, update, options) => {
    assert.equal(options?.session, session);
    // The real lifecycle hooks must accept the exact update; they run before the disabled database call.
    await realSwapUpdateOne(copy(filter), copy(update)).exec().catch((error) => {
      if (error?.code === 'SWAP_LIFECYCLE_VIOLATION' || error?.name === 'ValidationError') throw error;
    });
    await state.beforeUpdate?.(filter);
    const row = state.requests.find((entry) => matches(entry, filter));
    if (!row || state.forceZeroMatch) return { matchedCount: 0, modifiedCount: 0 };
    Object.assign(row, copy(update.$set), { __v: (row.__v ?? 0) + 1 });
    return { matchedCount: 1, modifiedCount: 1 };
  });

  // #38 never writes schedules, templates, declarations or users, and never saves or deletes requests.
  const forbidden = [];
  const refuse = (Model, method) => forbidden.push(t.mock.method(Model, method, () => {
    throw new Error(`${Model.modelName}.${method} must not be called by #38`);
  }));
  for (const Model of [StudentSchedule, Lecture, Tutorial, ElectiveSchedule, ElectiveDeclaration, User]) {
    for (const method of ['create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'bulkWrite']) refuse(Model, method);
  }
  for (const method of ['create', 'insertMany', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'bulkWrite']) refuse(SwapRequest, method);
  forbidden.push(t.mock.method(SwapRequest.prototype, 'save', async () => { throw new Error('SwapRequest.save must not be called by #38'); }));
  t.after(() => assert.ok(forbidden.every((method) => method.mock.callCount() === 0), 'A forbidden write was made during #38'));
  return { state, session, locks, updates };
}

function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function history(asOf = RECEIVED, student = STUDENT) {
  const res = response();
  await getMySwapRequests({ user: { _id: student }, swapReceivedAt: asOf }, res, (error) => { res.forwarded = error; });
  return res;
}
const storedOf = (state, row) => state.requests.find((entry) => same(entry, row));
const lockIds = (locks) => [...new Set(locks.mock.calls.map(({ arguments: [filter] }) => String(filter._id)))].sort();
// Every status returned must be the stored status: nothing is assumed at read time.
const assertStoredStatuses = (state, res) => {
  for (const row of res.body.requests) assert.equal(row.status, storedOf(state, { _id: row.requestId }).status, row.requestId);
};

// ---------------------------------------------------------------- Requester and completer history

test('requester history shows all four statuses with groups, dates and closure messages, newest first', async (t) => {
  const open = swapRequest({ submittedAt: day('2020-01-03') });
  const completed = swapRequest({ status: 'COMPLETED', closedAt: day('2020-01-05'), completion: completion(OTHER, 2, 1) });
  const withdrawn = swapRequest({ status: 'WITHDRAWN', closedAt: day('2020-01-04'), academicTerm: OLD_TERM_ID });
  const expiredWindow = swapRequest({ status: 'EXPIRED', closedAt: day('2019-03-15'), closeReason: 'SWAP_WINDOW_CLOSED', academicTerm: OLD_TERM_ID });
  const expiredChanged = swapRequest({ status: 'EXPIRED', closedAt: day('2019-03-10'), closeReason: 'ASSIGNMENT_CHANGED', academicTerm: OLD_TERM_ID });
  const { state, session, updates } = fixture(t, { requests: [open, completed, withdrawn, expiredWindow, expiredChanged] });
  const res = await history();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.requests.map((row) => row.requestId),
    [completed, withdrawn, open, expiredWindow, expiredChanged].map((row) => String(row._id)));
  const byId = new Map(res.body.requests.map((row) => [row.requestId, row]));
  assert.deepEqual(byId.get(String(open._id)), {
    requestId: String(open._id), status: 'OPEN', term: { _id: String(TERM_ID), name: 'Winter 2019' }, role: 'REQUESTER',
    originalAssignment: { groupNumber: 1, tutorialNumber: 1 }, preferences: [pref(2, 1), pref(3, 1)], newAssignment: null,
    submittedAt: open.submittedAt, lastEditedAt: null, closedAt: null, closeReason: null, closeMessage: null,
  });
  const done = byId.get(String(completed._id));
  assert.deepEqual([done.status, done.newAssignment, done.closedAt.getTime(), done.closeMessage],
    ['COMPLETED', { groupNumber: 2, tutorialNumber: 1 }, completed.closedAt.getTime(), null]);
  assert.deepEqual(byId.get(String(withdrawn._id)).term, { _id: String(OLD_TERM_ID), name: 'Spring 2019' });
  assert.equal(byId.get(String(withdrawn._id)).status, 'WITHDRAWN');
  assert.deepEqual([byId.get(String(expiredWindow._id)).closeReason, byId.get(String(expiredWindow._id)).closeMessage],
    ['SWAP_WINDOW_CLOSED', SWAP_CLOSE_REASON_MESSAGES.SWAP_WINDOW_CLOSED]);
  assert.deepEqual([byId.get(String(expiredChanged._id)).closeReason, byId.get(String(expiredChanged._id)).closeMessage],
    ['ASSIGNMENT_CHANGED', SWAP_CLOSE_REASON_MESSAGES.ASSIGNMENT_CHANGED]);
  // Privacy: the completing student is never revealed to the requester.
  assert.ok(!JSON.stringify(res.body).includes(String(OTHER)));
  for (const row of res.body.requests) assert.equal(row.completion, undefined);
  assert.equal(updates.mock.callCount(), 0);
  assert.equal(session.withTransaction.mock.callCount(), 0);
  assertStoredStatuses(state, res);
});

test('completer history shows the swap from the completer\'s side without the requester\'s details', async (t) => {
  const completedByMe = swapRequest({ student: OTHER, status: 'COMPLETED', closedAt: day('2020-01-06'), lastEditedAt: day('2020-01-03'),
    originalAssignment: { studentSchedule: oid(41), groupNumber: 2, tutorialNumber: 2 }, preferences: [pref(1)],
    courseCodes: ['CSEN 101', 'CSEN 999'], completion: completion(STUDENT, 1, 1) });
  const someoneElsesOpen = swapRequest({ student: OTHER });
  const completedByOther = swapRequest({ student: THIRD, status: 'COMPLETED', closedAt: day('2020-01-07'), completion: completion(OTHER, 1, 2) });
  fixture(t, { requests: [completedByMe, someoneElsesOpen, completedByOther] });
  const res = await history();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.requests, [{
    requestId: String(completedByMe._id), status: 'COMPLETED', term: { _id: String(TERM_ID), name: 'Winter 2019' }, role: 'COMPLETER',
    previousAssignment: { groupNumber: 1, tutorialNumber: 1 }, newAssignment: { groupNumber: 2, tutorialNumber: 2 },
    completedAt: completedByMe.closedAt,
  }]);
  const text = JSON.stringify(res.body);
  for (const secret of [String(OTHER), String(THIRD), String(oid(41)), 'CSEN 999',
    completedByMe.submittedAt.toISOString(), completedByMe.lastEditedAt.toISOString()]) {
    assert.ok(!text.includes(secret), secret);
  }
});

test('a student with both kinds of history gets each request once, and never other students\' requests', async (t) => {
  const mine = swapRequest({ status: 'WITHDRAWN', closedAt: day('2020-01-04') });
  const completedByMe = swapRequest({ student: OTHER, status: 'COMPLETED', closedAt: day('2020-01-06'), completion: completion(STUDENT, 1, 1) });
  const notMine = swapRequest({ student: THIRD, status: 'COMPLETED', closedAt: day('2020-01-07'), completion: completion(OTHER, 3, 1) });
  const { state } = fixture(t, { requests: [mine, completedByMe, notMine] });
  state.duplicateRows = true;
  state.leakRows = true;
  const res = await history();
  assert.deepEqual(res.body.requests.map((row) => [row.requestId, row.role]),
    [[String(completedByMe._id), 'COMPLETER'], [String(mine._id), 'REQUESTER']]);
});

test('an empty history returns no requests and writes nothing', async (t) => {
  const { session, updates } = fixture(t);
  const res = await history();
  assert.deepEqual([res.statusCode, res.body], [200, { requests: [] }]);
  assert.equal(session.withTransaction.mock.callCount(), 0);
  assert.equal(updates.mock.callCount(), 0);
});

// ---------------------------------------------------------------- Expiry persisted by GET /me

test('an OPEN request past the swap deadline is persisted as EXPIRED before the history is returned', async (t) => {
  const open = swapRequest();
  const { state, locks, session } = fixture(t, { requests: [open] });
  const res = await history(CLOSE_AT);
  const stored = storedOf(state, open);
  assert.deepEqual([stored.status, stored.closeReason, stored.closedAt.getTime(), stored.__v],
    ['EXPIRED', 'SWAP_WINDOW_CLOSED', CLOSE_AT.getTime(), 1]);
  assert.deepEqual([res.body.requests[0].status, res.body.requests[0].closeMessage], ['EXPIRED', SWAP_CLOSE_REASON_MESSAGES.SWAP_WINDOW_CLOSED]);
  assert.deepEqual(lockIds(locks), [CURRICULUM_LOCK_ID, String(TERM_ID)].sort());
  assert.equal(session.endSession.mock.callCount(), session.withTransaction.mock.callCount());
  assertStoredStatuses(state, res);
});

test('OPEN requests from older terms expire with SWAP_WINDOW_CLOSED, and several stale requests expire together', async (t) => {
  const old = swapRequest({ academicTerm: OLD_TERM_ID });
  const changed = swapRequest({ originalAssignment: { studentSchedule: STUDENT_SCHEDULE, groupNumber: 1, tutorialNumber: 2 } });
  const { state, updates } = fixture(t, { requests: [old, changed] });
  const res = await history();
  assert.deepEqual([storedOf(state, old).status, storedOf(state, old).closeReason], ['EXPIRED', 'SWAP_WINDOW_CLOSED']);
  assert.deepEqual([storedOf(state, changed).status, storedOf(state, changed).closeReason], ['EXPIRED', 'ASSIGNMENT_CHANGED']);
  assert.equal(updates.mock.callCount(), 2);
  assertStoredStatuses(state, res);
});

test('a changed, moved or removed assignment expires the OPEN request with ASSIGNMENT_CHANGED', async (t) => {
  for (const [name, change] of [
    ['different tutorial', (state) => { state.assignments[0].tutorialNumber = 2; }],
    ['different group', (state) => { state.assignments[0].groupNumber = 3; }],
    ['recreated assignment record', (state) => { state.assignments[0]._id = oid(42); }],
    ['different semester', (state) => { state.assignments[0].semesterNumber = 3; }],
    ['assignment removed', (state) => { state.assignments = []; }],
  ]) {
    await t.test(name, async (st) => {
      const open = swapRequest();
      const { state } = fixture(st, { requests: [open] });
      change(state);
      const res = await history();
      assert.deepEqual([storedOf(state, open).status, storedOf(state, open).closeReason], ['EXPIRED', 'ASSIGNMENT_CHANGED']);
      assert.equal(res.body.requests[0].closeMessage, SWAP_CLOSE_REASON_MESSAGES.ASSIGNMENT_CHANGED);
    });
  }
});

test('a valid OPEN request is left untouched, with no transaction', async (t) => {
  const open = swapRequest();
  const { state, session, updates } = fixture(t, { requests: [open] });
  const before = copy(storedOf(state, open));
  const res = await history(new Date(CLOSE_AT.getTime() - 1));
  assert.equal(res.body.requests[0].status, 'OPEN');
  assert.deepEqual(storedOf(state, open), before);
  assert.equal(session.withTransaction.mock.callCount(), 0);
  assert.equal(updates.mock.callCount(), 0);
});

test('COMPLETED, WITHDRAWN and EXPIRED requests are never modified by the expiry pass', async (t) => {
  // Closed records keep legacy lecture-only preferences: the tutorial rule never reopens or rewrites them.
  const closed = [
    swapRequest({ status: 'COMPLETED', closedAt: day('2020-01-05'), completion: completion(OTHER, 2, 1), preferences: [pref(2)] }),
    swapRequest({ status: 'WITHDRAWN', closedAt: day('2020-01-06'), preferences: [pref(2), pref(3, 1)] }),
    swapRequest({ status: 'EXPIRED', closedAt: day('2020-01-07'), closeReason: 'ASSIGNMENT_CHANGED', preferences: [pref(3)] }),
  ];
  const stale = swapRequest();
  const { state, updates } = fixture(t, { requests: [...closed, stale] });
  const before = closed.map((row) => copy(row));
  await history(CLOSE_AT);
  assert.deepEqual(closed.map((row) => copy(storedOf(state, row))), before);
  assert.equal(updates.mock.callCount(), 1);
  assert.ok(same(updates.mock.calls[0].arguments[0]._id, stale._id));
  assert.equal(storedOf(state, stale).status, 'EXPIRED');
});

test('with no active term, OPEN requests expire under the curriculum lock alone', async (t) => {
  const open = swapRequest();
  const { state, locks } = fixture(t, { requests: [open] });
  state.terms[0].isActive = false;
  const res = await history();
  assert.deepEqual([storedOf(state, open).status, storedOf(state, open).closeReason], ['EXPIRED', 'SWAP_WINDOW_CLOSED']);
  assert.deepEqual(lockIds(locks), [CURRICULUM_LOCK_ID]);
  assertStoredStatuses(state, res);
});

test('GET /me expires legacy lecture-only and mixed OPEN requests with TUTORIAL_SELECTION_REQUIRED', async (t) => {
  for (const [name, preferences] of [['lecture-only', [pref(2), pref(3)]], ['mixed', [pref(2), pref(3, 1)]]]) {
    await t.test(name, async (st) => {
      const legacy = swapRequest({ preferences });
      const { state, locks, updates } = fixture(st, { requests: [legacy] });
      const original = copy(legacy);
      const res = await history();
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      const stored = storedOf(state, legacy);
      assert.deepEqual([stored.status, stored.closeReason, stored.closedAt.getTime(), stored.__v],
        ['EXPIRED', 'TUTORIAL_SELECTION_REQUIRED', RECEIVED.getTime(), 1]);
      // Kept for history: original preferences and assignment are unchanged.
      assert.deepEqual(stored.preferences, original.preferences);
      assert.deepEqual(stored.originalAssignment, original.originalAssignment);
      assert.equal(updates.mock.callCount(), 1);
      const [entry] = res.body.requests;
      assert.deepEqual([entry.requestId, entry.status, entry.closeReason, entry.closeMessage, entry.closedAt.getTime()],
        [String(legacy._id), 'EXPIRED', 'TUTORIAL_SELECTION_REQUIRED', SWAP_CLOSE_REASON_MESSAGES.TUTORIAL_SELECTION_REQUIRED, RECEIVED.getTime()]);
      assert.deepEqual(entry.preferences, original.preferences);
      assert.deepEqual(entry.originalAssignment, { groupNumber: 1, tutorialNumber: 1 });
      assert.deepEqual(lockIds(locks), [CURRICULUM_LOCK_ID, String(TERM_ID)].sort());
      assertStoredStatuses(state, res);
    });
  }
});

test('a closed window or changed assignment keeps priority over a missing tutorial', async (t) => {
  for (const [name, asOf, change, reason] of [
    ['deadline passed', CLOSE_AT, () => {}, 'SWAP_WINDOW_CLOSED'],
    ['assignment changed', RECEIVED, (state) => { state.assignments[0].tutorialNumber = 2; }, 'ASSIGNMENT_CHANGED'],
  ]) {
    await t.test(name, async (st) => {
      const legacy = swapRequest({ preferences: [pref(2), pref(3)] });
      const { state } = fixture(st, { requests: [legacy] });
      change(state);
      const res = await history(asOf);
      const stored = storedOf(state, legacy);
      assert.deepEqual([stored.status, stored.closeReason, stored.closedAt.getTime()], ['EXPIRED', reason, asOf.getTime()]);
      assert.deepEqual([res.body.requests[0].closeReason, res.body.requests[0].closeMessage], [reason, SWAP_CLOSE_REASON_MESSAGES[reason]]);
    });
  }
});

// ---------------------------------------------------------------- Concurrency

test('a request closed after the preview is re-read in the transaction and left as stored', async (t) => {
  const open = swapRequest();
  const { state, updates } = fixture(t, { requests: [open] });
  state.onTransaction = () => {
    Object.assign(storedOf(state, open), { status: 'COMPLETED', closedAt: day('2020-01-14'), completion: completion(OTHER, 2, 1), __v: 1 });
  };
  const res = await history(CLOSE_AT);
  assert.equal(updates.mock.callCount(), 0);
  assert.equal(storedOf(state, open).status, 'COMPLETED');
  assert.equal(res.body.requests[0].status, 'COMPLETED');
});

test('a request closed during the conditional update is not overwritten', async (t) => {
  const open = swapRequest();
  const { state } = fixture(t, { requests: [open] });
  state.beforeUpdate = () => { Object.assign(storedOf(state, open), { status: 'WITHDRAWN', closedAt: day('2020-01-14'), __v: 1 }); };
  const res = await history(CLOSE_AT);
  assert.equal(res.statusCode, 200);
  assert.deepEqual([storedOf(state, open).status, storedOf(state, open).closeReason], ['WITHDRAWN', null]);
  assert.equal(res.body.requests[0].status, 'WITHDRAWN');
});

test('a still-OPEN request that changed concurrently returns 409 and the aborted pass leaves no writes', async (t) => {
  const old = swapRequest({ academicTerm: OLD_TERM_ID });
  const open = swapRequest();
  const { state } = fixture(t, { requests: [old, open] });
  // The first update succeeds, the second matches nothing while its request is still OPEN.
  let calls = 0;
  state.beforeUpdate = () => { calls += 1; state.forceZeroMatch = calls === 2; };
  const res = await history(CLOSE_AT);
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_CHANGED']);
  assert.deepEqual([storedOf(state, open).status, storedOf(state, open).__v], ['OPEN', 0]);
  // Rolled back with the rest of the aborted transaction.
  assert.deepEqual([storedOf(state, old).status, storedOf(state, old).__v], ['OPEN', 0]);
});

test('a legacy request edited to exact pairs is never expired by a stale read', async (t) => {
  // 1. The edit commits after the preview but before the expiry transaction: the re-read finds it valid.
  const legacy = swapRequest({ preferences: [pref(2), pref(3)] });
  const { state, updates } = fixture(t, { requests: [legacy] });
  state.onTransaction = () => { Object.assign(storedOf(state, legacy), { preferences: [pref(2, 1)], lastEditedAt: day('2020-01-09'), __v: 1 }); };
  let res = await history();
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(updates.mock.callCount(), 0);
  const edited = storedOf(state, legacy);
  assert.deepEqual([edited.status, edited.closeReason, edited.closedAt, edited.preferences, edited.__v], ['OPEN', null, null, [pref(2, 1)], 1]);
  assert.deepEqual([res.body.requests[0].status, res.body.requests[0].preferences], ['OPEN', [pref(2, 1)]]);

  // 2. The edit lands between the re-read and the conditional update: the version no longer matches, so the
  // update writes nothing and the still-OPEN request aborts the pass with 409. (The fake transaction also
  // rolls back the simulated edit; what matters here is that EXPIRED is never written over it.)
  state.onTransaction = null;
  state.requests.splice(0, state.requests.length);
  const racing = swapRequest({ preferences: [pref(2), pref(3)] });
  state.requests.push(racing);
  state.beforeUpdate = () => { Object.assign(storedOf(state, racing), { preferences: [pref(3, 1)], __v: 1 }); };
  res = await history();
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_CHANGED']);
  const after = storedOf(state, racing);
  assert.deepEqual([after.status, after.closeReason, after.closedAt], ['OPEN', null, null]);
});

// ---------------------------------------------------------------- Stale rule, controller and routes

test('staleReason expires for a closed window, a changed assignment or a missing tutorial, in that priority order', () => {
  const active = { _id: TERM_ID, scheduleSwapEnd: CLOSE_AT };
  const live = { _id: STUDENT_SCHEDULE, major: MAJOR_ID, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 };
  const open = swapRequest();
  assert.equal(staleReason(open, { activeTerm: active, liveAssignment: live, asOf: new Date(CLOSE_AT.getTime() - 1) }), null);
  assert.equal(staleReason(open, { activeTerm: active, liveAssignment: live, asOf: CLOSE_AT }), 'SWAP_WINDOW_CLOSED');
  assert.equal(staleReason(open, { activeTerm: null, liveAssignment: live, asOf: RECEIVED }), 'SWAP_WINDOW_CLOSED');
  assert.equal(staleReason(swapRequest({ academicTerm: OLD_TERM_ID }), { activeTerm: active, liveAssignment: live, asOf: RECEIVED }), 'SWAP_WINDOW_CLOSED');
  // An unconfigured window never expires a request by time.
  assert.equal(staleReason(open, { activeTerm: { _id: TERM_ID }, liveAssignment: live, asOf: RECEIVED }), null);
  assert.equal(staleReason(open, { activeTerm: active, liveAssignment: { ...live, tutorialNumber: 2 }, asOf: RECEIVED }), 'ASSIGNMENT_CHANGED');
  assert.equal(staleReason(open, { activeTerm: active, liveAssignment: null, asOf: RECEIVED }), 'ASSIGNMENT_CHANGED');

  // A missing tutorial (lecture-only or mixed) expires the request, after the two reasons above.
  const valid = { activeTerm: active, liveAssignment: live, asOf: RECEIVED };
  for (const preferences of [[pref(2), pref(3)], [pref(2), pref(3, 1)], [{ groupNumber: 2 }]]) {
    const legacy = swapRequest({ preferences });
    assert.equal(staleReason(legacy, valid), 'TUTORIAL_SELECTION_REQUIRED', JSON.stringify(preferences));
    assert.equal(staleReason(legacy, { ...valid, asOf: CLOSE_AT }), 'SWAP_WINDOW_CLOSED');
    assert.equal(staleReason(legacy, { ...valid, activeTerm: null }), 'SWAP_WINDOW_CLOSED');
    assert.equal(staleReason(legacy, { ...valid, liveAssignment: { ...live, tutorialNumber: 2 } }), 'ASSIGNMENT_CHANGED');
  }
  // Callers that did not read preferences never trigger the legacy reason.
  assert.equal(staleReason(swapRequest({ preferences: undefined }), valid), null);
});

test('a missing server receipt time is a server error with no response body', async (t) => {
  fixture(t);
  const res = response();
  await getMySwapRequests({ user: { _id: STUDENT } }, res, (error) => { res.forwarded = error; });
  assert.ok(res.forwarded instanceof Error);
  assert.equal(res.body, undefined);
});

function routeClient(t) {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'swap-history-test-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  let user;
  t.mock.method(User, 'findById', () => query(() => user));
  const validToken = `Bearer ${jwt.sign({ sub: String(STUDENT), ver: 0 }, process.env.JWT_SECRET)}`;
  return ({ role, isActive = true, authorization = validToken } = {}) => {
    user = role ? { _id: STUDENT, role, isActive, tokenVersion: 0 } : null;
    const req = { method: 'GET', url: '/me', body: {}, query: {}, headers: {}, get: () => authorization };
    return new Promise((resolve, reject) => {
      const res = response();
      res.json = function (payload) { this.body = payload; resolve({ res: this, req }); return this; };
      swapRequestRoutes.handle(req, res, (error) => (error ? reject(error) : resolve({ res: { statusCode: 404 }, req })));
    });
  };
}

test('only authenticated, active normal students can read their swap history', async (t) => {
  const mine = swapRequest({ status: 'WITHDRAWN', closedAt: day('2020-01-04') });
  fixture(t, { requests: [mine] });
  const call = routeClient(t);
  const before = Date.now();
  const unauthenticated = await call({ role: 'normal_student', authorization: '' });
  assert.equal(unauthenticated.res.statusCode, 401);
  assert.ok(unauthenticated.req.swapReceivedAt instanceof Date && unauthenticated.req.swapReceivedAt.getTime() >= before);
  assert.equal((await call({ role: 'normal_student', authorization: 'Bearer invalid' })).res.statusCode, 401);
  assert.equal((await call({ role: 'normal_student', isActive: false })).res.statusCode, 403);
  for (const role of ROLES.filter((entry) => entry !== 'normal_student')) {
    assert.equal((await call({ role })).res.statusCode, 403, role);
  }
  const allowed = await call({ role: 'normal_student' });
  assert.equal(allowed.res.statusCode, 200);
  assert.deepEqual(allowed.res.body.requests.map((row) => row.requestId), [String(mine._id)]);
});

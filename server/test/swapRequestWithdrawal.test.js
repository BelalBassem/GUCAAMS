import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import SwapRequest from '../models/swapRequestModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';
import Major from '../models/majorModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import User, { ROLES } from '../models/userModel.js';
import { CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { emptyDays } from '../config/generatedTimetable.js';
import { SWAP_CLOSE_REASON_MESSAGES } from '../models/swapRequestModel.js';
import {
  withdrawSwapRequestHandler, completeSwapRequestHandler, updateSwapRequest, getMySwapRequests,
} from '../controllers/swapRequestController.js';
import swapRequestRoutes from '../routes/swapRequestRoutes.js';

// Captured before any mock: the real query hooks check every swap request update the service makes.
const realSwapUpdateOne = SwapRequest.updateOne.bind(SwapRequest);

const oid = (number) => new mongoose.Types.ObjectId(number.toString(16).padStart(24, '0'));
const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);
const pref = (groupNumber, tutorialNumber = null) => ({ groupNumber, tutorialNumber });

const course = (id, code) => ({ _id: oid(id), code, name: code, lectureHours: 2, tutorialHours: 2, labHours: 0, courseType: 'CORE' });
const OFFERING_A = { _id: oid(2), course: course(1, 'CSEN 101'), instructors: [] };
const ROOM = { _id: oid(5), roomLocation: 'C1.101' };
const MAJOR = { _id: oid(6), name: 'Computer Science and Engineering' };
const TERM_ID = oid(7);
const OTHER_TERM_ID = oid(70);
const VIEWER = oid(8);
const VIEWER_SCHEDULE = oid(40);
const SECOND = oid(150);
// The window is in the past, so only the receipt time decides.
const OPEN_AT = new Date('2020-01-01T00:00:00.000Z');
const CLOSE_AT = new Date('2020-01-15T00:00:00.000Z');
const RECEIVED = new Date('2020-01-10T12:00:00.000Z');

// Supports equality, $in, $ne, $or and dotted paths into arrays.
const valueAt = (row, path) => path.split('.').reduce((value, key) =>
  (Array.isArray(value) ? value.map((entry) => entry?.[key]) : value?.[key]), row);
function matchValue(actual, expected) {
  if (expected && typeof expected === 'object' && '$in' in expected) return expected.$in.some((value) => matchValue(actual, value));
  if (expected && typeof expected === 'object' && '$ne' in expected) return !matchValue(actual, expected.$ne);
  if (Array.isArray(actual)) return actual.some((value) => same(value, expected));
  return same(actual, expected);
}
const matches = (row, filter = {}) => Object.entries(filter).every(([path, expected]) =>
  (path === '$or' ? expected.some((branch) => matches(row, branch)) : matchValue(valueAt(row, path), expected)));

// Chainable, awaitable stand-in for a Mongoose query. The resolver sees whether lean() was used.
function query(resolve) {
  return {
    leanMode: false,
    select(fields) { this.selected = fields; return this; },
    populate() { return this; },
    sort() { return this; },
    session() { return this; },
    lean() { this.leanMode = true; return this; },
    then(onFulfilled, onRejected) { return Promise.resolve().then(() => resolve(this)).then(onFulfilled, onRejected); },
  };
}

// Plain-object copy that keeps ObjectIds and Dates, so Mongoose casting cannot alter the service's update.
const copy = (value) => (Array.isArray(value) ? value.map(copy)
  : value && typeof value === 'object' && value.constructor === Object
    ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)])) : value);

function template(id, groupNumber, tutorialNumber = null) {
  const row = { _id: oid(id), academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber,
    ...(tutorialNumber ? { tutorialNumber } : {}), publicationStatus: 'published', __v: 0, ...emptyDays() };
  const meeting = (componentType) => ({ courseOffering: OFFERING_A._id, componentType, room: ROOM._id,
    instructor: { name: 'Dr. Teacher', instructorType: componentType === 'LECTURE' ? 'Lecturer' : 'TA Tutorial' } });
  if (tutorialNumber) row.sunday[0].everyWeek = meeting('TUTORIAL');
  else row.saturday[0].everyWeek = meeting('LECTURE');
  return row;
}
const once = (change) => { let done = false; return () => { if (!done) { done = true; change(); } }; };

// The viewer (owner of their own requests) is at G1/T1. Published pairs G1/T1-T2, G2/T1-T2 and G3/T1 share CSEN 101.
function fixture(t) {
  const state = {
    terms: [{ _id: TERM_ID, name: 'Winter 2019', isActive: true, isArchived: false, scheduleSwapStart: OPEN_AT, scheduleSwapEnd: CLOSE_AT }],
    users: [{ _id: VIEWER, role: 'normal_student', isActive: true, __v: 0 }],
    assignments: [{ _id: VIEWER_SCHEDULE, student: VIEWER, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 }],
    lectures: [template(10, 1), template(20, 2), template(30, 3)],
    tutorials: [template(11, 1, 1), template(12, 1, 2), template(21, 2, 1), template(22, 2, 2), template(31, 3, 1)],
    electives: [],
    declarations: [],
    offerings: [OFFERING_A],
    requests: [],
    transactions: 0,
    order: [],
    lockIds: [],
    onTransaction: null,
  };
  // Reads return copies, as a database does; non-lean findOne returns a hydrated document.
  const findAll = (key) => (filter) => query(() => state[key].filter((row) => matches(row, filter)).map((row) => ({ ...row })));
  const findFirst = (key) => (filter) => query(() => { const row = state[key].find((entry) => matches(entry, filter)); return row ? { ...row } : null; });
  const termReads = t.mock.method(AcademicTerm, 'findOne', findFirst('terms'));
  t.mock.method(AcademicTerm, 'find', findAll('terms'));
  t.mock.method(AcademicTerm, 'findById', (id) => query(() => { const row = state.terms.find((entry) => same(entry._id, id)); return row ? { ...row } : null; }));
  t.mock.method(StudentSchedule, 'find', findAll('assignments'));
  t.mock.method(StudentSchedule, 'findOne', findFirst('assignments'));
  t.mock.method(ElectiveDeclaration, 'find', findAll('declarations'));
  t.mock.method(ElectiveDeclaration, 'findOne', findFirst('declarations'));
  for (const [Model, key] of [[Lecture, 'lectures'], [Tutorial, 'tutorials'], [ElectiveSchedule, 'electives']]) {
    t.mock.method(Model, 'find', findAll(key));
    t.mock.method(Model, 'findOne', findFirst(key));
  }
  t.mock.method(CourseOffering, 'find', findAll('offerings'));
  t.mock.method(Room, 'find', () => query(() => [ROOM]));
  t.mock.method(Major, 'find', () => query(() => [MAJOR]));
  t.mock.method(User, 'find', findAll('users'));
  t.mock.method(SwapRequest, 'find', findAll('requests'));
  const exists = t.mock.method(SwapRequest, 'exists', (filter) => query(() => {
    const row = state.requests.find((entry) => matches(entry, filter));
    return row ? { _id: row._id } : null;
  }));
  t.mock.method(SwapRequest, 'findOne', (filter) => query((current) => {
    const row = state.requests.find((entry) => matches(entry, filter));
    if (!row) return null;
    return current.leanMode ? { ...row } : SwapRequest.hydrate({ ...row });
  }));
  t.mock.method(SwapRequest, 'init', async () => { state.order.push('init'); return SwapRequest; });

  // Like the shared term lock, transactions run one at a time; a failure inside the work restores
  // everything written during that attempt. Checks before each transaction are not serialized.
  let queue = Promise.resolve();
  const session = {
    withTransaction: t.mock.fn((work, options) => {
      const run = queue.then(async () => {
        assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
        state.transactions += 1;
        state.order.push('transaction');
        await state.onTransaction?.(state.transactions); // a concurrent, committed change
        const snapshot = { requests: state.requests.map((row) => ({ ...row })), assignments: state.assignments.map((row) => ({ ...row })) };
        try { return await work(); } catch (error) {
          state.requests = snapshot.requests;
          state.assignments = snapshot.assignments;
          throw error;
        }
      });
      queue = run.catch(() => {});
      return run;
    }),
    endSession: t.mock.fn(async () => {}),
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => OfferingTermLock);
  t.mock.method(OfferingTermLock, 'updateOne', async (filter, update, options) => {
    if (update.$inc) assert.equal(options.session, session);
    state.lockIds.push(String(filter._id));
    return { matchedCount: 1 };
  });
  // Completion (#37) only: the shared student lock and the two assignment moves.
  const studentLocks = t.mock.method(User, 'updateMany', async (filter, update, options) => {
    assert.equal(options.session, session);
    const rows = state.users.filter((row) => matches(row, filter));
    for (const row of rows) row.__v = (row.__v ?? 0) + 1;
    return { matchedCount: rows.length };
  });
  const scheduleUpdates = t.mock.method(StudentSchedule, 'updateOne', async (filter, update, options) => {
    assert.equal(options?.session, session);
    const row = state.assignments.find((entry) => matches(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    Object.assign(row, update.$set);
    return { matchedCount: 1, modifiedCount: 1 };
  });
  const swapUpdates = t.mock.method(SwapRequest, 'updateOne', async (filter, update, options) => {
    assert.equal(options?.session, session);
    // The real lifecycle hooks must accept the exact update; they run before the disabled database call.
    await realSwapUpdateOne(copy(filter), copy(update)).exec().catch((error) => {
      if (error?.code === 'SWAP_LIFECYCLE_VIOLATION' || error?.name === 'ValidationError') throw error;
    });
    const row = state.requests.find((entry) => matches(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    // Document validation of the resulting state.
    await SwapRequest.hydrate({ ...row }).set(copy(update.$set)).validate();
    Object.assign(row, update.$set, { __v: (row.__v ?? 0) + 1 });
    return { matchedCount: 1, modifiedCount: 1 };
  });
  // Edits (#35) only: optimistic concurrency rejects a save over a newer version.
  const saves = t.mock.method(SwapRequest.prototype, 'save', async function (options) {
    assert.equal(options?.session, session);
    await this.validate();
    const index = state.requests.findIndex((row) => same(row._id, this._id));
    if (index === -1 || state.requests[index].__v !== (this.__v ?? 0)) {
      throw Object.assign(new Error('No matching document found'), { name: 'VersionError' });
    }
    state.requests[index] = { ...this.toObject(), __v: (this.__v ?? 0) + 1 };
    return this;
  });

  // Withdrawal never writes anything but the request; these models are never written at all.
  const forbidden = [];
  const forbid = (Model, methods, { allowSave = false } = {}) => {
    for (const method of methods) {
      forbidden.push(t.mock.method(Model, method, () => { throw new Error(`${Model.modelName}.${method} must not be called`); }));
    }
    if (!allowSave) forbidden.push(t.mock.method(Model.prototype, 'save', async () => { throw new Error(`${Model.modelName}.save must not be called`); }));
  };
  const writes = ['create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'bulkWrite'];
  for (const Model of [Lecture, Tutorial, ElectiveSchedule, ElectiveDeclaration, AcademicRecord, CourseOffering]) forbid(Model, writes);
  forbid(StudentSchedule, writes.filter((method) => method !== 'updateOne'));
  forbid(User, writes.filter((method) => method !== 'updateMany'));
  forbid(SwapRequest, writes.filter((method) => method !== 'updateOne'), { allowSave: true });
  t.after(() => assert.ok(forbidden.every((method) => method.mock.callCount() === 0), 'Unrelated data was written'));
  return { state, termReads, exists, swapUpdates, scheduleUpdates, studentLocks, saves };
}

// After a withdrawal-only scenario: no assignment moved, no student locked, no document saved.
function assertOnlyRequestWritten(fx) {
  assert.equal(fx.scheduleUpdates.mock.callCount(), 0, 'StudentSchedule was written');
  assert.equal(fx.studentLocks.mock.callCount(), 0, 'Students were locked');
  assert.equal(fx.saves.mock.callCount(), 0, 'A swap request document was saved');
}

let sequence = 0;
// The viewer's own request; overrides change any stored field.
function addOwnRequest(state, preferences, overrides = {}) {
  sequence += 1;
  const row = { _id: oid(400 + sequence), student: VIEWER, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: VIEWER_SCHEDULE, groupNumber: 1, tutorialNumber: 1 }, courseCodes: ['CSEN 101'],
    preferences, status: 'OPEN', submittedAt: new Date(OPEN_AT.getTime() + sequence * 1000),
    lastEditedAt: null, closedAt: null, closeReason: null, completion: null, createdAt: OPEN_AT, updatedAt: OPEN_AT, __v: 0, ...overrides };
  state.requests.push(row);
  return row;
}
// Another student with an account, a live StudentSchedule and an OPEN request.
function addRequester(state, groupNumber, tutorialNumber, preferences) {
  sequence += 1;
  const student = oid(200 + sequence);
  const scheduleId = oid(300 + sequence);
  state.users.push({ _id: student, role: 'normal_student', isActive: true, __v: 0 });
  state.assignments.push({ _id: scheduleId, student, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber, tutorialNumber });
  const row = { _id: oid(400 + sequence), student, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: scheduleId, groupNumber, tutorialNumber }, courseCodes: ['CSEN 101'],
    preferences, status: 'OPEN', submittedAt: new Date(OPEN_AT.getTime() + sequence * 1000),
    lastEditedAt: null, closedAt: null, closeReason: null, completion: null, createdAt: OPEN_AT, updatedAt: OPEN_AT, __v: 0 };
  state.requests.push(row);
  return row;
}

function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function call(handler, req) {
  const res = response();
  await handler(req, res, (error) => { res.forwarded = error; });
  return res;
}
const withdraw = (id, { student = VIEWER, receivedAt = RECEIVED, body = {} } = {}) =>
  call(withdrawSwapRequestHandler, { user: { _id: student }, params: { id: String(id) }, body, swapReceivedAt: receivedAt });
const complete = (id, { student = VIEWER, receivedAt = RECEIVED } = {}) =>
  call(completeSwapRequestHandler, { user: { _id: student }, params: { id: String(id) }, body: {}, swapReceivedAt: receivedAt });
const edit = (id, body, { student = VIEWER, receivedAt = RECEIVED } = {}) =>
  call(updateSwapRequest, { user: { _id: student }, params: { id: String(id) }, body, swapReceivedAt: receivedAt });
const history = (student = VIEWER, receivedAt = RECEIVED) =>
  call(getMySwapRequests, { user: { _id: student }, swapReceivedAt: receivedAt });

const rowById = (state, id) => state.requests.find((row) => same(row._id, id));
const assignmentOf = (state, student) => state.assignments.find((row) => same(row.student, student));
const pairOf = (row) => ({ groupNumber: row.groupNumber, tutorialNumber: row.tutorialNumber });
const snapshotOf = (state) => JSON.stringify([state.requests, state.assignments]);
const occupancy = (state) => state.assignments.map((row) => `${row.groupNumber}/${row.tutorialNumber}`).sort();
const mentions = (body, ids) => ids.some((id) => JSON.stringify(body).includes(String(id)));
const notOpen = (status, closeReason = null) => ({ error: 'Only open swap requests can be withdrawn', code: 'SWAP_REQUEST_NOT_OPEN',
  status, closeReason, closeMessage: closeReason ? SWAP_CLOSE_REASON_MESSAGES[closeReason] : null });
const HISTORY_KEYS = ['closeMessage', 'closeReason', 'closedAt', 'lastEditedAt', 'newAssignment', 'originalAssignment',
  'preferences', 'requestId', 'role', 'status', 'submittedAt', 'term'];

// ---------------------------------------------------------------- Withdrawal

test('withdrawing an OPEN request persists WITHDRAWN, closedAt and a null closeReason, and changes nothing else', async (t) => {
  const fx = fixture(t);
  const { state } = fx;
  const own = addOwnRequest(state, [pref(2, 1), pref(3, 1)]);
  const assignments = JSON.stringify(state.assignments);
  const res = await withdraw(own._id);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(Object.keys(res.body), ['request']);
  const { request } = res.body;
  assert.deepEqual(Object.keys(request).sort(), HISTORY_KEYS);
  assert.deepEqual([request.requestId, request.status, request.role], [String(own._id), 'WITHDRAWN', 'REQUESTER']);
  assert.deepEqual(request.term, { _id: String(TERM_ID), name: 'Winter 2019' });
  assert.deepEqual(request.originalAssignment, { groupNumber: 1, tutorialNumber: 1 });
  assert.deepEqual(request.preferences, [pref(2, 1), pref(3, 1)]);
  assert.deepEqual([request.newAssignment, request.closeReason, request.closeMessage, request.lastEditedAt], [null, null, null, null]);
  assert.equal(request.closedAt.getTime(), RECEIVED.getTime());

  const stored = rowById(state, own._id);
  assert.deepEqual([stored.status, stored.closeReason, stored.completion, stored.__v], ['WITHDRAWN', null, null, 1]);
  assert.equal(stored.closedAt.getTime(), RECEIVED.getTime());
  assert.deepEqual(stored.preferences, [pref(2, 1), pref(3, 1)]);
  assert.deepEqual(stored.originalAssignment, own.originalAssignment);
  // One transaction under the term and curriculum locks; index setup before it.
  assert.deepEqual(state.order, ['init', 'transaction']);
  assert.ok(state.lockIds.includes(String(TERM_ID)) && state.lockIds.includes(CURRICULUM_LOCK_ID));
  assert.equal(JSON.stringify(state.assignments), assignments);
  assertOnlyRequestWritten(fx);
});

test('hardening: closeReason is written as null, and a request carrying a completion record is never withdrawn', async (t) => {
  const fx = fixture(t);
  const { state, swapUpdates } = fx;
  // A stored OPEN request with a leftover reason (only possible through writes that bypass Mongoose).
  const leftoverReason = addOwnRequest(state, [pref(2, 1)], { closeReason: 'ASSIGNMENT_CHANGED' });
  let res = await withdraw(leftoverReason._id);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  const [, update] = swapUpdates.mock.calls[0].arguments;
  assert.ok(Object.hasOwn(update.$set, 'closeReason') && update.$set.closeReason === null);
  assert.deepEqual([rowById(state, leftoverReason._id).status, rowById(state, leftoverReason._id).closeReason], ['WITHDRAWN', null]);

  // A stored OPEN request with a completion record: the update matches nothing and nothing is written.
  const withCompletion = addOwnRequest(state, [pref(2, 1)],
    { completion: { completedBy: SECOND, requesterNewAssignment: { groupNumber: 2, tutorialNumber: 1 } } });
  const before = snapshotOf(state);
  res = await withdraw(withCompletion._id);
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_CHANGED']);
  assert.equal(snapshotOf(state), before);
  assert.ok(!mentions(res.body, [SECOND]));
  assertOnlyRequestWritten(fx);
});

test('another student\'s request and a missing request give the same 404, with no work and no identity', async (t) => {
  const fx = fixture(t);
  const { state } = fx;
  const others = addRequester(state, 2, 1, [pref(1, 1)]);
  const before = snapshotOf(state);
  const foreign = await withdraw(others._id);
  const missing = await withdraw(oid(999));
  for (const res of [foreign, missing]) {
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.body, { error: 'Swap request not found', code: 'SWAP_REQUEST_NOT_FOUND' });
  }
  assert.ok(!mentions(foreign.body, [others.student, others.originalAssignment.studentSchedule]));
  assert.equal(snapshotOf(state), before);
  assert.equal(state.transactions, 0);
  assert.equal(rowById(state, others._id).status, 'OPEN');
  assertOnlyRequestWritten(fx);
});

test('COMPLETED, WITHDRAWN and EXPIRED requests are refused with 409 and left unchanged; a second withdrawal is refused', async (t) => {
  const fx = fixture(t);
  const { state } = fx;
  const completed = addOwnRequest(state, [pref(2)], { status: 'COMPLETED', closedAt: OPEN_AT,
    completion: { completedBy: SECOND, requesterNewAssignment: { groupNumber: 2, tutorialNumber: 1 } } });
  const withdrawn = addOwnRequest(state, [pref(2)], { status: 'WITHDRAWN', closedAt: OPEN_AT });
  const expired = addOwnRequest(state, [pref(2)], { status: 'EXPIRED', closedAt: OPEN_AT, closeReason: 'ASSIGNMENT_CHANGED' });
  const before = snapshotOf(state);
  for (const [row, expected] of [[completed, notOpen('COMPLETED')], [withdrawn, notOpen('WITHDRAWN')],
    [expired, notOpen('EXPIRED', 'ASSIGNMENT_CHANGED')]]) {
    const res = await withdraw(row._id);
    assert.equal(res.statusCode, 409, row.status);
    assert.deepEqual(res.body, expected, row.status);
    assert.ok(!mentions(res.body, [SECOND]), 'completion details leaked');
  }
  assert.equal(snapshotOf(state), before);
  assert.equal(state.transactions, 0);

  const open = addOwnRequest(state, [pref(2, 1)]);
  assert.equal((await withdraw(open._id)).statusCode, 200);
  const again = await withdraw(open._id);
  assert.deepEqual([again.statusCode, again.body], [409, notOpen('WITHDRAWN')]);
  assert.equal(rowById(state, open._id).__v, 1);
  assertOnlyRequestWritten(fx);
});

// ---------------------------------------------------------------- Deadline and expiry

test('the deadline uses the server receipt time: just before succeeds, at the deadline the request is expired and refused', async (t) => {
  const fx = fixture(t);
  const { state } = fx;
  const early = addOwnRequest(state, [pref(2, 1)]);
  const ok = await withdraw(early._id, { receivedAt: new Date(CLOSE_AT.getTime() - 1) });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  assert.equal(rowById(state, early._id).status, 'WITHDRAWN');

  const late = addOwnRequest(state, [pref(2, 1)]);
  const res = await withdraw(late._id, { receivedAt: CLOSE_AT });
  assert.deepEqual([res.statusCode, res.body], [409, notOpen('EXPIRED', 'SWAP_WINDOW_CLOSED')]);
  const stored = rowById(state, late._id);
  assert.deepEqual([stored.status, stored.closeReason], ['EXPIRED', 'SWAP_WINDOW_CLOSED']);
  assert.equal(stored.closedAt.getTime(), CLOSE_AT.getTime());
  assertOnlyRequestWritten(fx);
});

test('older-term and assignment-changed requests are persisted as EXPIRED with their reason and refused', async (t) => {
  const fx = fixture(t);
  const { state } = fx;
  // Legacy lecture-only preferences on purpose: the window and assignment reasons keep priority over
  // TUTORIAL_SELECTION_REQUIRED.
  const olderTerm = addOwnRequest(state, [pref(2)], { academicTerm: OTHER_TERM_ID });
  const moved = addOwnRequest(state, [pref(2)],
    { originalAssignment: { studentSchedule: VIEWER_SCHEDULE, groupNumber: 1, tutorialNumber: 2 } });
  let res = await withdraw(olderTerm._id);
  assert.deepEqual([res.statusCode, res.body], [409, notOpen('EXPIRED', 'SWAP_WINDOW_CLOSED')]);
  res = await withdraw(moved._id);
  assert.deepEqual([res.statusCode, res.body], [409, notOpen('EXPIRED', 'ASSIGNMENT_CHANGED')]);
  assert.deepEqual([rowById(state, olderTerm._id).status, rowById(state, olderTerm._id).closeReason], ['EXPIRED', 'SWAP_WINDOW_CLOSED']);
  assert.deepEqual([rowById(state, moved._id).status, rowById(state, moved._id).closeReason], ['EXPIRED', 'ASSIGNMENT_CHANGED']);
  assert.ok(state.requests.every((row) => row.status !== 'WITHDRAWN'));
  assertOnlyRequestWritten(fx);
});

test('a legacy lecture-only or mixed OPEN request is expired first and withdrawal is refused', async (t) => {
  const fx = fixture(t);
  const { state, swapUpdates } = fx;
  const assignments = JSON.stringify(state.assignments);
  for (const preferences of [[pref(2), pref(3)], [pref(2), pref(3, 1)]]) {
    const legacy = addOwnRequest(state, preferences);
    const original = copy(legacy);
    const updatesBefore = swapUpdates.mock.callCount();
    const res = await withdraw(legacy._id);
    assert.deepEqual([res.statusCode, res.body], [409, notOpen('EXPIRED', 'TUTORIAL_SELECTION_REQUIRED')], JSON.stringify(preferences));
    assert.equal(res.body.closeMessage, SWAP_CLOSE_REASON_MESSAGES.TUTORIAL_SELECTION_REQUIRED);
    // The whole request was expired by the #38 pass, never withdrawn, and kept with its original preferences.
    const stored = rowById(state, legacy._id);
    assert.deepEqual([stored.status, stored.closeReason, stored.completion, stored.__v], ['EXPIRED', 'TUTORIAL_SELECTION_REQUIRED', null, 1]);
    assert.equal(stored.closedAt.getTime(), RECEIVED.getTime());
    assert.deepEqual(stored.preferences, original.preferences);
    assert.deepEqual(stored.originalAssignment, original.originalAssignment);
    assert.equal(swapUpdates.mock.callCount() - updatesBefore, 1); // the expiry only; no withdrawal update
    // #38: the owner still sees it in history, with the same reason and message.
    const list = await history();
    assert.equal(list.statusCode, 200, JSON.stringify(list.body));
    const entry = list.body.requests.find((row) => row.requestId === String(legacy._id));
    assert.deepEqual([entry.status, entry.closeReason, entry.closeMessage, entry.preferences],
      ['EXPIRED', 'TUTORIAL_SELECTION_REQUIRED', SWAP_CLOSE_REASON_MESSAGES.TUTORIAL_SELECTION_REQUIRED, original.preferences]);
    assert.equal(entry.closedAt.getTime(), RECEIVED.getTime());
  }
  assert.ok(state.requests.every((row) => row.status !== 'WITHDRAWN'));
  assert.equal(JSON.stringify(state.assignments), assignments);
  assertOnlyRequestWritten(fx);
});

test('a request that becomes stale during the transaction is rolled back, expired by the #38 pass and refused', async (t) => {
  const fx = fixture(t);
  const { state } = fx;
  const deadline = addOwnRequest(state, [pref(2, 1)]);
  state.onTransaction = once(() => { state.terms[0].scheduleSwapEnd = OPEN_AT; });
  let res = await withdraw(deadline._id);
  assert.deepEqual([res.statusCode, res.body], [409, notOpen('EXPIRED', 'SWAP_WINDOW_CLOSED')]);
  assert.equal(rowById(state, deadline._id).status, 'EXPIRED');
  state.terms[0].scheduleSwapEnd = CLOSE_AT;

  const reassigned = addOwnRequest(state, [pref(2, 1)]);
  state.onTransaction = once(() => { assignmentOf(state, VIEWER).tutorialNumber = 2; });
  res = await withdraw(reassigned._id);
  assert.deepEqual([res.statusCode, res.body], [409, notOpen('EXPIRED', 'ASSIGNMENT_CHANGED')]);
  assert.equal(rowById(state, reassigned._id).status, 'EXPIRED');
  assert.ok(state.requests.every((row) => row.status !== 'WITHDRAWN'));
  assertOnlyRequestWritten(fx);
});

// ---------------------------------------------------------------- Concurrency

test('withdrawal racing a completion: exactly one succeeds and nothing is partly applied', async (t) => {
  const { state } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  const before = occupancy(state);
  const [withdrawn, completed] = await Promise.all([withdraw(request._id, { student: request.student }), complete(request._id)]);
  assert.deepEqual([withdrawn.statusCode, completed.statusCode].sort(), [200, 409],
    JSON.stringify([withdrawn.body, completed.body]));
  const stored = rowById(state, request._id);
  if (withdrawn.statusCode === 200) {
    assert.equal(completed.body.code, 'SWAP_REQUEST_NOT_OPEN');
    assert.deepEqual([stored.status, stored.completion], ['WITHDRAWN', null]);
    assert.deepEqual(pairOf(assignmentOf(state, VIEWER)), { groupNumber: 1, tutorialNumber: 1 });
    assert.deepEqual(pairOf(assignmentOf(state, request.student)), { groupNumber: 2, tutorialNumber: 1 });
  } else {
    assert.deepEqual(withdrawn.body, notOpen('COMPLETED'));
    assert.equal(stored.status, 'COMPLETED');
    assert.deepEqual(pairOf(assignmentOf(state, VIEWER)), { groupNumber: 2, tutorialNumber: 1 });
    assert.deepEqual(pairOf(assignmentOf(state, request.student)), { groupNumber: 1, tutorialNumber: 1 });
  }
  assert.deepEqual(occupancy(state), before); // seats are never duplicated or lost
});

test('withdrawal racing an edit: no lost update; the request ends WITHDRAWN either way', async (t) => {
  const { state } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  const owner = request.student;
  const [withdrawn, edited] = await Promise.all([
    withdraw(request._id, { student: owner }),
    edit(request._id, { preferences: [pref(3, 1)] }, { student: owner }),
  ]);
  assert.equal(withdrawn.statusCode, 200, JSON.stringify(withdrawn.body));
  const stored = rowById(state, request._id);
  assert.equal(stored.status, 'WITHDRAWN');
  if (edited.statusCode === 200) {
    // The edit committed first; the withdrawal re-read it and reports the edited preferences.
    assert.deepEqual(stored.preferences, [pref(3, 1)]);
    assert.deepEqual(withdrawn.body.request.preferences, [pref(3, 1)]);
    assert.equal(stored.__v, 2);
  } else {
    assert.deepEqual([edited.statusCode, edited.body.code], [409, 'SWAP_REQUEST_NOT_OPEN']);
    assert.deepEqual(stored.preferences, [pref(1, 1)]);
    assert.equal(stored.__v, 1);
  }
  assert.equal(stored.closedAt.getTime(), RECEIVED.getTime());
});

test('two simultaneous withdrawals: one succeeds, the other is refused, and the request is written once', async (t) => {
  const fx = fixture(t);
  const { state, swapUpdates } = fx;
  const own = addOwnRequest(state, [pref(2, 1)]);
  const results = await Promise.all([withdraw(own._id), withdraw(own._id)]);
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 409]);
  assert.deepEqual(results.find((res) => res.statusCode === 409).body, notOpen('WITHDRAWN'));
  assert.equal(swapUpdates.mock.callCount(), 1);
  assert.equal(rowById(state, own._id).__v, 1);
  assertOnlyRequestWritten(fx);
});

// ---------------------------------------------------------------- Input, history and route

test('an invalid ID or any request body is rejected before any database work; a missing receipt time is a server error', async (t) => {
  const fx = fixture(t);
  const { state, termReads, exists } = fx;
  const own = addOwnRequest(state, [pref(2, 1)]);
  let res = await withdraw('not-an-id');
  assert.deepEqual([res.statusCode, res.body.code], [400, 'INVALID_ID']);
  for (const body of [{ extra: true }, { status: 'WITHDRAWN' }, { closeReason: null }]) {
    res = await withdraw(own._id, { body });
    assert.deepEqual([res.statusCode, res.body.code], [400, 'INVALID_REQUEST'], JSON.stringify(body));
  }
  res = await withdraw(own._id, { receivedAt: null });
  assert.ok(res.forwarded instanceof Error);
  assert.equal(res.body, undefined);
  assert.equal(exists.mock.callCount(), 0);
  assert.equal(termReads.mock.callCount(), 0);
  assert.equal(rowById(state, own._id).status, 'OPEN');
  assertOnlyRequestWritten(fx);
});

test('#38 history shows the withdrawn request exactly as the withdrawal response reported it', async (t) => {
  const fx = fixture(t);
  const { state } = fx;
  const own = addOwnRequest(state, [pref(3, 1)]);
  const res = await withdraw(own._id);
  assert.equal(res.statusCode, 200);
  const list = await history();
  assert.equal(list.statusCode, 200, JSON.stringify(list.body));
  const entry = list.body.requests.find((row) => row.requestId === String(own._id));
  assert.deepEqual([entry.status, entry.role, entry.closeReason, entry.closeMessage, entry.newAssignment],
    ['WITHDRAWN', 'REQUESTER', null, null, null]);
  assert.equal(entry.closedAt.getTime(), RECEIVED.getTime());
  // The response was built from the snapshot; it equals the entry built from the persisted record.
  assert.deepEqual(res.body.request, entry);
  assertOnlyRequestWritten(fx);
});

function routeClient(t) {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'swap-withdrawal-test-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const userId = String(oid(80));
  let user;
  t.mock.method(User, 'findById', () => query(() => user));
  const validToken = `Bearer ${jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET)}`;
  return (method, url, { role, isActive = true, authorization = validToken } = {}) => {
    user = role ? { _id: userId, role, isActive, tokenVersion: 0 } : null;
    const req = { method, url, body: {}, query: {}, headers: {}, get: () => authorization };
    return new Promise((resolve, reject) => {
      const res = response();
      res.json = function (payload) { this.body = payload; resolve({ res: this, req }); return this; };
      swapRequestRoutes.handle(req, res, (error) => (error ? reject(error) : resolve({ res: { statusCode: 404 }, req })));
    });
  };
}

test('only authenticated, active normal students reach POST /:id/withdraw, with a server receipt time', async (t) => {
  fixture(t);
  const request = routeClient(t);
  const url = `/${oid(50)}/withdraw`;
  assert.equal((await request('POST', url, { role: 'normal_student', authorization: '' })).res.statusCode, 401);
  assert.equal((await request('POST', url, { role: 'normal_student', authorization: 'Bearer invalid' })).res.statusCode, 401);
  assert.equal((await request('POST', url, { role: 'normal_student', isActive: false })).res.statusCode, 403);
  for (const role of ROLES.filter((entry) => entry !== 'normal_student')) {
    assert.equal((await request('POST', url, { role })).res.statusCode, 403, role);
  }
  // An allowed student reaches the handler; the unknown request is reported as missing.
  const allowed = await request('POST', url, { role: 'normal_student' });
  assert.deepEqual([allowed.res.statusCode, allowed.res.body.code], [404, 'SWAP_REQUEST_NOT_FOUND']);
  assert.ok(allowed.req.swapReceivedAt instanceof Date);
});

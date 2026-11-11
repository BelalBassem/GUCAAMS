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
import DraftSchedule from '../models/draftScheduleModel.js';
import { CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { emptyDays } from '../config/generatedTimetable.js';
import { completeSwapRequestHandler } from '../controllers/swapRequestController.js';
import { readAssignedSchedule } from '../controllers/generatedScheduleReadService.js';
import swapRequestRoutes from '../routes/swapRequestRoutes.js';
import { templateMeetings } from '../config/advisingSeats.js';

// Captured before any mock: the real query hooks check every swap request update the service makes.
const realSwapUpdateOne = SwapRequest.updateOne.bind(SwapRequest);

const oid = (number) => new mongoose.Types.ObjectId(number.toString(16).padStart(24, '0'));
const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);
const pref = (groupNumber, tutorialNumber = null) => ({ groupNumber, tutorialNumber });

const course = (id, code) => ({ _id: oid(id), code, name: code, lectureHours: 2, tutorialHours: 2, labHours: 0, courseType: 'CORE' });
const OFFERING_A = { _id: oid(2), course: course(1, 'CSEN 101'), instructors: [] };
const OFFERING_B = { _id: oid(3), course: course(4, 'CSEN 102'), instructors: [] };
const OFFERING_E1 = { _id: oid(91), course: course(90, 'ELCT 901'), instructors: [] };
const OFFERING_E2 = { _id: oid(93), course: course(92, 'ELCT 902'), instructors: [] };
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

// Supports equality, $in, $ne and dotted paths into arrays.
const valueAt = (row, path) => path.split('.').reduce((value, key) =>
  (Array.isArray(value) ? value.map((entry) => entry?.[key]) : value?.[key]), row);
function matchValue(actual, expected) {
  if (expected && typeof expected === 'object' && '$in' in expected) return expected.$in.some((value) => matchValue(actual, value));
  if (expected && typeof expected === 'object' && '$ne' in expected) return !matchValue(actual, expected.$ne);
  if (Array.isArray(actual)) return actual.some((value) => same(value, expected));
  return same(actual, expected);
}
const matches = (row, filter = {}) => Object.entries(filter).every(([path, expected]) => matchValue(valueAt(row, path), expected));

// Chainable, awaitable stand-in for a Mongoose query. The resolver sees the selected fields.
function query(resolve) {
  return {
    select(fields) { this.selected = fields; return this; },
    populate() { return this; },
    sort() { return this; },
    session() { return this; },
    lean() { return this; },
    then(onFulfilled, onRejected) { return Promise.resolve().then(() => resolve(this)).then(onFulfilled, onRejected); },
  };
}

// Plain-object copy that keeps ObjectIds and Dates, so Mongoose casting cannot alter the service's update.
const copy = (value) => (Array.isArray(value) ? value.map(copy)
  : value && typeof value === 'object' && value.constructor === Object
    ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, copy(entry)])) : value);

function template(id, groupNumber, tutorialNumber = null, { offering = OFFERING_A, publicationStatus = 'published', lab = false } = {}) {
  const row = { _id: oid(id), academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber,
    ...(tutorialNumber ? { tutorialNumber } : {}), publicationStatus, __v: 0, ...emptyDays() };
  const meeting = (componentType) => ({ courseOffering: offering._id, componentType, room: ROOM._id,
    instructor: { name: 'Dr. Teacher', instructorType: { LECTURE: 'Lecturer', TUTORIAL: 'TA Tutorial', LAB: 'TA Lab' }[componentType] } });
  if (tutorialNumber) row.sunday[0].everyWeek = meeting('TUTORIAL');
  else row.saturday[0].everyWeek = meeting('LECTURE');
  if (tutorialNumber && lab) row.wednesday[0].everyWeek = meeting('LAB');
  return row;
}

// blocks: [[blockNumber, [offerings]]]
function electiveSchedule(id, groupNumber, tutorialNumber, blocks) {
  return { _id: oid(id), academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber, tutorialNumber,
    publicationStatus: 'published', __v: 0,
    blocks: blocks.map(([blockNumber, offerings]) => ({ blockNumber,
      lecture: { day: 'monday', slot: blockNumber + 1 }, tutorial: { day: 'tuesday', slot: blockNumber + 1 },
      options: offerings.map((offering) => ({ courseOffering: offering._id,
        lecture: { room: ROOM._id, instructorId: null }, tutorial: { room: ROOM._id, instructorId: null } })) })) };
}
const choose = (offering, blockNumber = 1) => ({ blockNumber, courseOffering: offering._id });
const once = (change) => { let done = false; return () => { if (!done) { done = true; change(); } }; };

// Completer (viewer) at G1/T1 (CSEN 101). Published pairs: G1/T1-T3, G2/T1-T2 and G3/T1 share CSEN 101;
// G2/T3 has CSEN 102; G3/T2 is a draft.
function fixture(t) {
  const state = {
    terms: [{ _id: TERM_ID, name: 'Winter 2019', isActive: true, isArchived: false, scheduleSwapStart: OPEN_AT, scheduleSwapEnd: CLOSE_AT }],
    users: [{ _id: VIEWER, role: 'normal_student', isActive: true, __v: 0 }],
    assignments: [{ _id: VIEWER_SCHEDULE, student: VIEWER, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 }],
    lectures: [template(10, 1), template(20, 2), template(30, 3)],
    tutorials: [template(11, 1, 1), template(12, 1, 2), template(13, 1, 3), template(21, 2, 1), template(22, 2, 2),
      template(23, 2, 3, { offering: OFFERING_B }), template(31, 3, 1), template(32, 3, 2, { publicationStatus: 'draft' })],
    electives: [],
    declarations: [],
    drafts: [],
    offerings: [OFFERING_A, OFFERING_B, OFFERING_E1, OFFERING_E2],
    requests: [],
    transactions: 0,
    order: [],
    lockIds: [],
    lockedStudents: [],
    onTransaction: null,
    failMoveFor: null,
  };
  const findAll = (key) => (filter) => query(() => state[key].filter((row) => matches(row, filter)).map((row) => ({ ...row })));
  const findFirst = (key) => (filter) => query(() => { const row = state[key].find((entry) => matches(entry, filter)); return row ? { ...row } : null; });
  const termReads = t.mock.method(AcademicTerm, 'findOne', findFirst('terms'));
  t.mock.method(AcademicTerm, 'findById', (id) => query(() => state.terms.find((row) => same(row._id, id)) ?? null));
  t.mock.method(StudentSchedule, 'find', findAll('assignments'));
  t.mock.method(StudentSchedule, 'findOne', findFirst('assignments'));
  t.mock.method(ElectiveDeclaration, 'find', findAll('declarations'));
  t.mock.method(ElectiveDeclaration, 'findOne', findFirst('declarations'));
  t.mock.method(DraftSchedule, 'find', findAll('drafts'));
  t.mock.method(DraftSchedule, 'exists', (filter) => query(() => state.drafts.find((row) => same(row.academicTerm, filter.academicTerm)
    && row.selectedMeetings?.length) ?? null));
  for (const [Model, key] of [[Lecture, 'lectures'], [Tutorial, 'tutorials'], [ElectiveSchedule, 'electives']]) {
    t.mock.method(Model, 'find', findAll(key));
    t.mock.method(Model, 'findOne', findFirst(key));
  }
  t.mock.method(CourseOffering, 'find', findAll('offerings'));
  t.mock.method(Room, 'find', () => query(() => [ROOM]));
  t.mock.method(Major, 'find', () => query(() => [MAJOR]));
  t.mock.method(User, 'find', findAll('users'));
  t.mock.method(SwapRequest, 'findOne', findFirst('requests'));
  t.mock.method(SwapRequest, 'init', async () => { state.order.push('init'); return SwapRequest; });

  // Like the shared term lock, transactions run one at a time; a failure inside the work
  // restores everything written during that attempt. Reads and checks before the transaction
  // are not serialized, so competing requests still race between their checks and their writes.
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
  // The shared student lock: one version increment for both students.
  t.mock.method(User, 'updateMany', async (filter, update, options) => {
    assert.deepEqual(update, { $inc: { __v: 1 } });
    assert.equal(options.session, session);
    const rows = state.users.filter((row) => matches(row, filter));
    for (const row of rows) row.__v = (row.__v ?? 0) + 1;
    state.lockedStudents.push(filter._id.$in.map(String));
    return { matchedCount: rows.length };
  });
  const swapUpdates = t.mock.method(SwapRequest, 'updateOne', async (filter, update, options) => {
    assert.equal(options?.session, session);
    // The real lifecycle hooks must accept the exact update; they run before the disabled database call.
    await realSwapUpdateOne(copy(filter), copy(update)).exec().catch((error) => {
      if (error?.code === 'SWAP_LIFECYCLE_VIOLATION' || error?.name === 'ValidationError') throw error;
    });
    const row = state.requests.find((entry) => matches(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    // Document validation of the resulting state, including the completion record's shape.
    await SwapRequest.hydrate({ ...row }).set(copy(update.$set)).validate();
    Object.assign(row, update.$set, { __v: (row.__v ?? 0) + 1 });
    return { matchedCount: 1, modifiedCount: 1 };
  });
  t.mock.method(StudentSchedule, 'updateOne', async (filter, update, options) => {
    assert.equal(options?.session, session);
    assert.deepEqual(Object.keys(update), ['$set']);
    assert.deepEqual(Object.keys(update.$set).sort(), ['groupNumber', 'tutorialNumber']);
    const row = state.assignments.find((entry) => matches(entry, filter));
    if (!row || same(row.student, state.failMoveFor)) return { matchedCount: 0, modifiedCount: 0 };
    Object.assign(row, update.$set);
    return { matchedCount: 1, modifiedCount: 1 };
  });

  // Only the request, the two assignments and the student lock may be written.
  const forbidden = [];
  const forbid = (Model, methods) => {
    for (const method of methods) {
      forbidden.push(t.mock.method(Model, method, () => { throw new Error(`${Model.modelName}.${method} must not be called by #37`); }));
    }
    forbidden.push(t.mock.method(Model.prototype, 'save', async () => { throw new Error(`${Model.modelName}.save must not be called by #37`); }));
  };
  const writes = ['create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'bulkWrite'];
  for (const Model of [Lecture, Tutorial, ElectiveSchedule, ElectiveDeclaration, AcademicRecord, CourseOffering]) forbid(Model, writes);
  forbid(SwapRequest, writes.filter((method) => method !== 'updateOne'));
  forbid(StudentSchedule, writes.filter((method) => method !== 'updateOne'));
  forbid(User, writes.filter((method) => method !== 'updateMany'));
  t.after(() => assert.ok(forbidden.every((method) => method.mock.callCount() === 0), 'Unexpected data was written during #37'));
  return { state, termReads, swapUpdates };
}

let sequence = 0;
// A requester with an account, a live StudentSchedule and an OPEN request. Pass null for live or user to omit them.
function addRequester(state, groupNumber, tutorialNumber, preferences, { request = {}, live = {}, user = {}, selections = null } = {}) {
  sequence += 1;
  const student = oid(200 + sequence);
  const scheduleId = oid(300 + sequence);
  if (user !== null) state.users.push({ _id: student, role: 'normal_student', isActive: true, __v: 0, ...user });
  if (live !== null) state.assignments.push({ _id: scheduleId, student, academicTerm: TERM_ID, major: MAJOR._id,
    semesterNumber: 1, groupNumber, tutorialNumber, ...live });
  if (selections) state.declarations.push({ _id: oid(500 + sequence), student, academicTerm: TERM_ID, selections, revision: 0, __v: 0 });
  const row = { _id: oid(400 + sequence), student, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: scheduleId, groupNumber, tutorialNumber }, courseCodes: ['CSEN 101'],
    preferences, status: 'OPEN', submittedAt: new Date(OPEN_AT.getTime() + sequence * 1000),
    lastEditedAt: null, closedAt: null, closeReason: null, completion: null, createdAt: OPEN_AT, updatedAt: OPEN_AT, __v: 0, ...request };
  state.requests.push(row);
  return row;
}
const declareForViewer = (state, selections) =>
  state.declarations.push({ _id: oid(60), student: VIEWER, academicTerm: TERM_ID, selections, revision: 0, __v: 0 });

function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function complete(requestId, { receivedAt = RECEIVED, student = VIEWER, body = {} } = {}) {
  const res = response();
  await completeSwapRequestHandler({ user: { _id: student }, params: { id: String(requestId) }, body, swapReceivedAt: receivedAt },
    res, (error) => { res.forwarded = error; });
  return res;
}
const rowById = (state, key, id) => state[key].find((row) => same(row._id, id));
const assignmentOf = (state, student) => state.assignments.find((row) => same(row.student, student));
const pairOf = (row) => ({ groupNumber: row.groupNumber, tutorialNumber: row.tutorialNumber });
const snapshotOf = (state) => JSON.stringify([state.requests, state.assignments]);

// No student/user/StudentSchedule/declaration IDs, completion record, identity fields or timestamps anywhere.
const FORBIDDEN_KEYS = new Set(['student', 'studentId', 'user', 'userId', 'email', 'fullName', 'originalAssignment', 'studentSchedule',
  'completion', 'completedBy', 'requesterNewAssignment', 'preferences', 'courseCodes', 'submittedAt', 'lastEditedAt',
  'createdAt', 'updatedAt', 'closedAt', 'closeReason', '__v']);
function assertAnonymous(body, state) {
  const secrets = new Set([...state.users, ...state.assignments, ...state.declarations].map((row) => String(row._id)));
  (function walk(value, path) {
    assert.ok(!(value instanceof Date), `timestamp at ${path}`);
    if (value instanceof mongoose.Types.ObjectId) return assert.ok(!secrets.has(String(value)), `identifying ID at ${path}`);
    if (Array.isArray(value)) return value.forEach((entry, index) => walk(entry, `${path}[${index}]`));
    if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) { assert.ok(!FORBIDDEN_KEYS.has(key), `${path}.${key}`); walk(entry, `${path}.${key}`); }
      return undefined;
    }
    return assert.ok(!secrets.has(String(value)), `identifying value at ${path}`);
  })(body, 'body');
}

// ---------------------------------------------------------------- Model

const isLifecycleViolation = (error) => error?.code === 'SWAP_LIFECYCLE_VIOLATION';
const COMPLETION = { completedBy: VIEWER, requesterNewAssignment: { groupNumber: 1, tutorialNumber: 1 } };

test('the query hooks allow a completion record only on the OPEN -> COMPLETED transition', async () => {
  const id = oid(99);
  const completing = realSwapUpdateOne({ _id: id, status: 'OPEN' }, { $set: { status: 'COMPLETED', closedAt: RECEIVED, completion: COMPLETION } });
  await assert.rejects(completing.exec(), (error) => !isLifecycleViolation(error));
  assert.equal(completing.getUpdate().$inc.__v, 1);
  // Kept for #35 compatibility: completing without a record is not a lifecycle violation.
  await assert.rejects(realSwapUpdateOne({ _id: id, status: 'OPEN' }, { $set: { status: 'COMPLETED', closedAt: RECEIVED } }).exec(),
    (error) => !isLifecycleViolation(error));
  for (const update of [
    { $set: { status: 'WITHDRAWN', closedAt: RECEIVED, completion: COMPLETION } },
    { $set: { status: 'EXPIRED', closedAt: RECEIVED, closeReason: 'ASSIGNMENT_CHANGED', completion: COMPLETION } },
    { $set: { completion: COMPLETION } },
    { $set: { status: 'COMPLETED', closedAt: RECEIVED }, $unset: { completion: 1 } },
    { $set: { status: 'COMPLETED', closedAt: RECEIVED, completion: null } },
  ]) {
    await assert.rejects(async () => realSwapUpdateOne({ _id: id, status: 'OPEN' }, update).exec(), isLifecycleViolation, JSON.stringify(update));
  }
});

test('documents hold a completion record only when COMPLETED, and a closed record cannot change it', async () => {
  const base = new SwapRequest({ student: oid(201), academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: oid(301), groupNumber: 2, tutorialNumber: 1 },
    courseCodes: ['CSEN 101'], preferences: [pref(1)], submittedAt: RECEIVED }).toObject();
  await assert.rejects(SwapRequest.hydrate({ ...base, __v: 0, completion: COMPLETION }).validate(), /Only completed/);
  const completed = SwapRequest.hydrate({ ...base, __v: 0, status: 'COMPLETED', closedAt: RECEIVED, completion: COMPLETION });
  await completed.validate();
  completed.completion = { completedBy: oid(9), requesterNewAssignment: { groupNumber: 3, tutorialNumber: 1 } };
  await assert.rejects(completed.validate(), /cannot be changed/);
  await assert.rejects(SwapRequest.hydrate({ ...base, __v: 0, status: 'COMPLETED', closedAt: RECEIVED,
    completion: { requesterNewAssignment: { groupNumber: 1, tutorialNumber: 1 } } }).validate(), /completedBy/);
});

// ---------------------------------------------------------------- Completion

test('completing swaps both assignments, completes the request with a completion record, and answers anonymously', async (t) => {
  const { state } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  const res = await complete(request._id);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(Object.keys(res.body).sort(),
    ['expiredRequestId', 'newAssignment', 'previousAssignment', 'requestId', 'schedule', 'slots', 'status']);
  assert.deepEqual([res.body.requestId, res.body.status, res.body.expiredRequestId], [String(request._id), 'COMPLETED', null]);
  assert.deepEqual(res.body.previousAssignment, { groupNumber: 1, tutorialNumber: 1 });
  assert.deepEqual(res.body.newAssignment, { groupNumber: 2, tutorialNumber: 1 });
  assert.deepEqual(res.body.schedule.map((row) => row.courseCode), ['CSEN 101']);
  assert.equal(res.body.slots.length, 5);
  assertAnonymous(res.body, state);
  // Both StudentSchedule records keep their IDs and exchange group/tutorial.
  assert.deepEqual(pairOf(rowById(state, 'assignments', VIEWER_SCHEDULE)), { groupNumber: 2, tutorialNumber: 1 });
  assert.deepEqual(pairOf(rowById(state, 'assignments', request.originalAssignment.studentSchedule)), { groupNumber: 1, tutorialNumber: 1 });
  const stored = rowById(state, 'requests', request._id);
  assert.equal(stored.status, 'COMPLETED');
  assert.equal(stored.closedAt.getTime(), RECEIVED.getTime());
  assert.equal(stored.closeReason, null);
  assert.ok(same(stored.completion.completedBy, VIEWER));
  assert.deepEqual(stored.completion.requesterNewAssignment, { groupNumber: 1, tutorialNumber: 1 });
  assert.equal(stored.__v, 1);
  // One transaction under the term and curriculum locks, both students locked, index setup before it.
  assert.equal(state.transactions, 1);
  assert.deepEqual(state.order, ['init', 'transaction']);
  assert.ok(state.lockIds.includes(String(TERM_ID)) && state.lockIds.includes(CURRICULUM_LOCK_ID));
  assert.deepEqual(state.lockedStudents, [[String(VIEWER), String(request.student)].sort()]);
});

test('the completer\'s own OPEN request expires in the same transaction', async (t) => {
  const { state } = fixture(t);
  const own = addRequester(state, 1, 1, [pref(3, 1)], { user: null, live: null,
    request: { student: VIEWER, originalAssignment: { studentSchedule: VIEWER_SCHEDULE, groupNumber: 1, tutorialNumber: 1 } } });
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  const res = await complete(request._id);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.expiredRequestId, String(own._id));
  const expired = rowById(state, 'requests', own._id);
  assert.deepEqual([expired.status, expired.closeReason, expired.completion], ['EXPIRED', 'ASSIGNMENT_CHANGED', null]);
  assert.equal(expired.closedAt.getTime(), RECEIVED.getTime());
  assert.equal(rowById(state, 'requests', request._id).status, 'COMPLETED');
  assert.equal(state.transactions, 1);
});

test('a completer may take a request outside their own desired pairs; lecture and tutorial are exchanged atomically', async (t) => {
  const { state, swapUpdates } = fixture(t);
  // Student A (the completer, G1/T1) wants G3/T1, but completes C's request: C is at G2/T2 and wants G1/T1.
  const own = addRequester(state, 1, 1, [pref(3, 1)], { user: null, live: null,
    request: { student: VIEWER, originalAssignment: { studentSchedule: VIEWER_SCHEDULE, groupNumber: 1, tutorialNumber: 1 } } });
  const request = addRequester(state, 2, 2, [pref(1, 1)]);
  const res = await complete(request._id);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.previousAssignment, res.body.newAssignment],
    [{ groupNumber: 1, tutorialNumber: 1 }, { groupNumber: 2, tutorialNumber: 2 }]);
  assert.equal(res.body.expiredRequestId, String(own._id));
  assertAnonymous(res.body, state);
  // Both students' lecture group AND tutorial changed, on the same StudentSchedule records.
  assert.deepEqual(pairOf(rowById(state, 'assignments', VIEWER_SCHEDULE)), { groupNumber: 2, tutorialNumber: 2 });
  assert.deepEqual(pairOf(rowById(state, 'assignments', request.originalAssignment.studentSchedule)), { groupNumber: 1, tutorialNumber: 1 });
  const stored = rowById(state, 'requests', request._id);
  assert.deepEqual([stored.status, stored.completion.requesterNewAssignment], ['COMPLETED', { groupNumber: 1, tutorialNumber: 1 }]);
  assert.ok(same(stored.completion.completedBy, VIEWER));
  const expired = rowById(state, 'requests', own._id);
  assert.deepEqual([expired.status, expired.closeReason, expired.preferences], ['EXPIRED', 'ASSIGNMENT_CHANGED', [pref(3, 1)]]);
  // One transaction: the completion, both moves and the own-request expiry commit together.
  assert.equal(state.transactions, 1);
  assert.equal(swapUpdates.mock.callCount(), 2);
});

test('legacy lecture-only and mixed requests are refused with 404 before any lock, transaction or write', async (t) => {
  const { state, swapUpdates } = fixture(t);
  const lectureOnly = addRequester(state, 2, 1, [pref(1)]);
  const mixed = addRequester(state, 2, 2, [pref(1, 1), pref(3)]); // includes the completer's exact pair
  for (const row of [lectureOnly, mixed]) {
    const before = snapshotOf(state);
    const res = await complete(row._id);
    assert.deepEqual([res.statusCode, res.body.code], [404, 'SWAP_REQUEST_NOT_FOUND'], JSON.stringify(row.preferences));
    assert.equal(snapshotOf(state), before);
  }
  assert.equal(state.transactions, 0);
  assert.deepEqual(state.lockIds, []);
  assert.deepEqual(state.lockedStudents, []);
  assert.equal(swapUpdates.mock.callCount(), 0);
  // Completion never expires another student's request; both stay OPEN until their owner's next action.
  assert.deepEqual([rowById(state, 'requests', lectureOnly._id).status, rowById(state, 'requests', mixed._id).status], ['OPEN', 'OPEN']);
  assert.deepEqual(pairOf(assignmentOf(state, VIEWER)), { groupNumber: 1, tutorialNumber: 1 });
});

test('the request ID alone authorizes nothing: every visibility rule is re-applied before any transaction', async (t) => {
  const { state } = fixture(t);
  const cases = [
    [() => ({ _id: oid(999) }), 404],
    [() => addRequester(state, 1, 2, [pref(1, 1)], { request: { student: VIEWER } }), 404],
    [() => addRequester(state, 2, 1, [pref(1, 1)], { request: { academicTerm: OTHER_TERM_ID } }), 404],
    [() => addRequester(state, 2, 1, [pref(1, 1)], { request: { semesterNumber: 2 }, live: { semesterNumber: 2 } }), 404],
    [() => addRequester(state, 2, 1, [pref(3, 1)]), 404],
    [() => addRequester(state, 2, 1, [pref(1, 2)]), 404],
    [() => addRequester(state, 2, 1, [pref(1, 1)], { live: { groupNumber: 3 } }), 404],
    [() => addRequester(state, 2, 1, [pref(1, 1)], { user: { isActive: false } }), 404],
    [() => addRequester(state, 2, 1, [pref(1, 1)], { user: { role: 'advising_student' } }), 404],
    [() => addRequester(state, 2, 3, [pref(1, 1)]), 404],
    [() => addRequester(state, 3, 2, [pref(1, 1)]), 404],
    [() => addRequester(state, 2, 1, [pref(1, 1)], { request: { status: 'WITHDRAWN', closedAt: OPEN_AT } }), 409, 'SWAP_REQUEST_NOT_OPEN'],
  ];
  for (const [index, [make, status, code = 'SWAP_REQUEST_NOT_FOUND']] of cases.entries()) {
    const row = make();
    const before = snapshotOf(state);
    const res = await complete(row._id);
    assert.deepEqual([res.statusCode, res.body.code], [status, code], `case ${index}`);
    assert.equal(snapshotOf(state), before, `case ${index}`);
  }
  assert.equal(state.transactions, 0);
});

test('electives: a compatible swap succeeds and leaves declarations unchanged', async (t) => {
  const { state } = fixture(t);
  state.electives.push(electiveSchedule(70, 1, 1, [[1, [OFFERING_E1]]]), electiveSchedule(71, 2, 1, [[1, [OFFERING_E1, OFFERING_E2]]]));
  declareForViewer(state, [choose(OFFERING_E1)]);
  const request = addRequester(state, 2, 1, [pref(1, 1)], { selections: [choose(OFFERING_E1)] });
  const declarations = JSON.stringify(state.declarations);
  const res = await complete(request._id);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.schedule.map((row) => row.courseCode), ['CSEN 101', 'ELCT 901']);
  assert.equal(JSON.stringify(state.declarations), declarations);
});

test('a swap rolls back both assignments when retained advising seats would overfill its destination', async (t) => {
  const { state } = fixture(t); const request = addRequester(state, 2, 1, [pref(1, 1)]);
  const meeting = templateMeetings(state).find((row) => row.sourceKind === 'LECTURE' && row.groupNumber === 1);
  // A retained draft and an assignment for one student count once before the swap.
  state.drafts.push({ _id: oid(20000), academicTerm: TERM_ID, student: VIEWER,
    selectedMeetings: [{ slotId: meeting.slotId, offeringId: OFFERING_A._id }] });
  for (let n = 0; n < 19; n++) state.drafts.push({ _id: oid(20100 + n), academicTerm: TERM_ID, student: oid(20200 + n),
    selectedMeetings: [{ slotId: meeting.slotId, offeringId: OFFERING_A._id }] });
  const before = snapshotOf(state);
  const res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [409, 'CAPACITY_EXCEEDED']);
  assert.equal(snapshotOf(state), before, 'request completion and both assignment moves must roll back');
});

test('electives: the completer\'s declared alternatives must exist at the requester\'s pair', async (t) => {
  const { state } = fixture(t);
  state.electives.push(electiveSchedule(70, 1, 1, [[1, [OFFERING_E1]], [2, [OFFERING_E1]]]), electiveSchedule(71, 2, 1, [[2, [OFFERING_E1]]]));
  declareForViewer(state, [choose(OFFERING_E1, 1)]);
  const request = addRequester(state, 2, 1, [pref(1, 1)], { selections: [choose(OFFERING_E1, 2)] });
  const res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [404, 'SWAP_REQUEST_NOT_FOUND']);
  assert.equal(state.transactions, 0);
});

test('electives: the requester\'s declared alternatives must exist at the completer\'s pair', async (t) => {
  const { state } = fixture(t);
  state.electives.push(electiveSchedule(70, 1, 1, [[1, [OFFERING_E1]]]), electiveSchedule(71, 2, 1, [[1, [OFFERING_E1]], [2, [OFFERING_E1]]]));
  declareForViewer(state, [choose(OFFERING_E1, 1)]);
  const request = addRequester(state, 2, 1, [pref(1, 1)], { selections: [choose(OFFERING_E1, 2)] });
  const res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [404, 'SWAP_REQUEST_NOT_FOUND']);
  assert.equal(state.transactions, 0);
});

// ---------------------------------------------------------------- Revalidation, concurrency and atomicity

test('a change during the transaction is rolled back and retried with fresh eligibility', async (t) => {
  const { state } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  state.onTransaction = once(() => { state.tutorials[3].__v += 1; });
  const res = await complete(request._id);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(state.order, ['init', 'transaction', 'transaction']);
  assert.equal(rowById(state, 'requests', request._id).status, 'COMPLETED');
});

test('eligibility that keeps changing fails with SCHEDULE_CHANGED after three attempts and changes nothing', async (t) => {
  const { state } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  state.onTransaction = () => { state.tutorials[3].__v += 1; };
  const before = snapshotOf(state);
  const res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SCHEDULE_CHANGED']);
  assert.equal(state.transactions, 3);
  assert.equal(snapshotOf(state), before);
});

test('a request edited or a requester moved during processing is re-evaluated and refused', async (t) => {
  const { state } = fixture(t);
  const edited = addRequester(state, 2, 1, [pref(1, 1)]);
  state.onTransaction = once(() => Object.assign(rowById(state, 'requests', edited._id), { preferences: [pref(3, 1)], __v: 1 }));
  let res = await complete(edited._id);
  assert.deepEqual([res.statusCode, res.body.code], [404, 'SWAP_REQUEST_NOT_FOUND']);
  assert.equal(rowById(state, 'requests', edited._id).status, 'OPEN');

  const moved = addRequester(state, 2, 2, [pref(1, 1)]);
  state.onTransaction = once(() => { assignmentOf(state, moved.student).tutorialNumber = 1; });
  res = await complete(moved._id);
  assert.deepEqual([res.statusCode, res.body.code], [404, 'SWAP_REQUEST_NOT_FOUND']);
  assert.equal(rowById(state, 'requests', moved._id).status, 'OPEN');
  assert.deepEqual(pairOf(assignmentOf(state, VIEWER)), { groupNumber: 1, tutorialNumber: 1 });
});

test('a requester who stops being an active normal student during processing is not swapped', async (t) => {
  const { state } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  state.onTransaction = once(() => { state.users.find((row) => same(row._id, request.student)).role = 'advising_student'; });
  const res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [404, 'SWAP_REQUEST_NOT_FOUND']);
  assert.equal(state.transactions, 1);
  assert.deepEqual(pairOf(assignmentOf(state, request.student)), { groupNumber: 2, tutorialNumber: 1 });
});

test('a request completed concurrently is refused, and it cannot be completed twice', async (t) => {
  const { state } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  state.onTransaction = once(() => Object.assign(rowById(state, 'requests', request._id), { status: 'COMPLETED', closedAt: OPEN_AT, __v: 1 }));
  let res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_NOT_OPEN']);
  assert.deepEqual(pairOf(assignmentOf(state, VIEWER)), { groupNumber: 1, tutorialNumber: 1 });
  assert.deepEqual(pairOf(assignmentOf(state, request.student)), { groupNumber: 2, tutorialNumber: 1 });

  // Sequential completions: the first succeeds, a second eligible completer finds the request closed.
  const next = addRequester(state, 2, 2, [pref(1, 1)]);
  state.users.push({ _id: SECOND, role: 'normal_student', isActive: true, __v: 0 });
  state.assignments.push({ _id: oid(151), student: SECOND, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber: 1, tutorialNumber: 2 });
  assert.equal((await complete(next._id)).statusCode, 200);
  res = await complete(next._id, { student: SECOND });
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_NOT_OPEN']);
  assert.deepEqual(pairOf(assignmentOf(state, SECOND)), { groupNumber: 1, tutorialNumber: 2 });
});

test('a failed write rolls back the whole swap: request, completion record and both assignments', async (t) => {
  const { state, swapUpdates } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  state.failMoveFor = VIEWER; // the completer's StudentSchedule no longer matches
  const before = snapshotOf(state);
  const res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_CHANGED']);
  assert.equal(swapUpdates.mock.callCount(), 1); // the request was completed before the failure...
  assert.equal(snapshotOf(state), before); // ...and everything was rolled back
  const stored = rowById(state, 'requests', request._id);
  assert.deepEqual([stored.status, stored.completion, stored.__v], ['OPEN', null, 0]);
});

// Lecture, tutorial, lab and declared-elective meetings as code|type|group|tutorial|lab, sorted.
const summarize = (sessions) => sessions.map((row) =>
  `${row.courseCode}|${row.type}|${row.groupNumber}|${row.tutorialNumber}|${row.labNumber}`).sort();
const meetingsOf = (timetable) => timetable.flatMap((course) => course.slots.flatMap((slot) => slot.meetings));
const expectedAt = (groupNumber) => [
  `CSEN 101|LAB|${groupNumber}|1|1`, `CSEN 101|LECTURE|${groupNumber}|null|null`, `CSEN 101|TUTORIAL|${groupNumber}|1|null`,
  `ELCT 901|LECTURE|${groupNumber}|1|null`, `ELCT 901|TUTORIAL|${groupNumber}|1|null`,
];

test('after a swap each student\'s complete timetable has the new pair\'s lecture, tutorial, lab and declared elective sessions', async (t) => {
  const { state } = fixture(t);
  state.tutorials = state.tutorials.map((row) => ([11, 21].includes(Number.parseInt(String(row._id), 16))
    ? template(Number.parseInt(String(row._id), 16), row.groupNumber, row.tutorialNumber, { lab: true }) : row));
  state.electives.push(electiveSchedule(70, 1, 1, [[1, [OFFERING_E1]]]), electiveSchedule(71, 2, 1, [[1, [OFFERING_E1, OFFERING_E2]]]));
  declareForViewer(state, [choose(OFFERING_E1)]);
  const request = addRequester(state, 2, 1, [pref(1, 1)], { selections: [choose(OFFERING_E1)] });
  assert.deepEqual(summarize((await readAssignedSchedule(VIEWER)).sessions), expectedAt(1));
  assert.deepEqual(summarize((await readAssignedSchedule(request.student)).sessions), expectedAt(2));

  const res = await complete(request._id);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  // The response timetable and both students' rebuilt schedules move every session, and only those.
  assert.deepEqual(summarize(meetingsOf(res.body.schedule)), expectedAt(2));
  const completer = await readAssignedSchedule(VIEWER);
  const requester = await readAssignedSchedule(request.student);
  assert.deepEqual(summarize(completer.sessions), expectedAt(2));
  assert.deepEqual(summarize(requester.sessions), expectedAt(1));
  assert.ok(completer.sessions.every((row) => [String(oid(20)), String(oid(21)), String(oid(71))].includes(row.sourceTemplateId)));
  assert.ok(requester.sessions.every((row) => [String(oid(10)), String(oid(11)), String(oid(70))].includes(row.sourceTemplateId)));
  // Registered subjects are unchanged for both.
  assert.deepEqual(completer.courses.map((row) => row.code), ['CSEN 101', 'ELCT 901']);
  assert.deepEqual(requester.courses.map((row) => row.code), ['CSEN 101', 'ELCT 901']);
});

const occupancy = (state) => state.assignments.map((row) => `${row.groupNumber}/${row.tutorialNumber}`).sort();

test('two competing completions by the same student: only one succeeds and no partial change remains', async (t) => {
  const { state } = fixture(t);
  const first = addRequester(state, 2, 1, [pref(1, 1)]);
  const second = addRequester(state, 3, 1, [pref(1, 1)]);
  const before = occupancy(state);
  const results = await Promise.all([complete(first._id), complete(second._id)]);
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 404], JSON.stringify(results.map((res) => res.body)));
  const [won, lost] = results[0].statusCode === 200 ? [first, second] : [second, first];
  // Once the winner commits, the loser's snapshot no longer matches; its retry finds the completer
  // in a group the other request does not accept.
  assert.deepEqual(pairOf(assignmentOf(state, VIEWER)), pairOf(won.originalAssignment));
  assert.deepEqual(pairOf(assignmentOf(state, won.student)), { groupNumber: 1, tutorialNumber: 1 });
  assert.deepEqual(pairOf(assignmentOf(state, lost.student)), pairOf(lost.originalAssignment));
  const winner = rowById(state, 'requests', won._id);
  const loser = rowById(state, 'requests', lost._id);
  assert.deepEqual([winner.status, String(winner.completion.completedBy)], ['COMPLETED', String(VIEWER)]);
  assert.deepEqual([loser.status, loser.completion, loser.__v], ['OPEN', null, 0]);
  assert.deepEqual(occupancy(state), before); // seats are exchanged, never duplicated or lost
});

test('two competing completers for the same request: only the first valid completion succeeds', async (t) => {
  const { state } = fixture(t);
  // The request accepts both completers' exact pairs: G1/T1 (the viewer) and G1/T2 (SECOND).
  const request = addRequester(state, 2, 1, [pref(1, 1), pref(1, 2)]);
  state.users.push({ _id: SECOND, role: 'normal_student', isActive: true, __v: 0 });
  state.assignments.push({ _id: oid(151), student: SECOND, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber: 1, tutorialNumber: 2 });
  const before = occupancy(state);
  const results = await Promise.all([complete(request._id), complete(request._id, { student: SECOND })]);
  assert.deepEqual(results.map((res) => res.statusCode).sort(), [200, 409]);
  const winnerIndex = results.findIndex((res) => res.statusCode === 200);
  const [winnerId, loserId] = winnerIndex === 0 ? [VIEWER, SECOND] : [SECOND, VIEWER];
  assert.equal(results[1 - winnerIndex].body.code, 'SWAP_REQUEST_NOT_OPEN');
  const stored = rowById(state, 'requests', request._id);
  assert.deepEqual([stored.status, String(stored.completion.completedBy)], ['COMPLETED', String(winnerId)]);
  assert.deepEqual(pairOf(assignmentOf(state, winnerId)), { groupNumber: 2, tutorialNumber: 1 });
  assert.deepEqual(pairOf(assignmentOf(state, request.student)),
    pairOf(winnerIndex === 0 ? { groupNumber: 1, tutorialNumber: 1 } : { groupNumber: 1, tutorialNumber: 2 }));
  assert.deepEqual(pairOf(assignmentOf(state, loserId)), winnerIndex === 0 ? { groupNumber: 1, tutorialNumber: 2 } : { groupNumber: 1, tutorialNumber: 1 });
  assert.deepEqual(occupancy(state), before);
});

// ---------------------------------------------------------------- Window, term and input

test('the window and term are checked before and inside the transaction', async (t) => {
  const { state } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  let res = await complete(request._id, { receivedAt: CLOSE_AT });
  assert.deepEqual([res.statusCode, res.body.code], [403, 'SWAP_WINDOW_CLOSED']);
  assert.equal(state.transactions, 0);

  state.onTransaction = once(() => { state.terms[0].scheduleSwapEnd = OPEN_AT; });
  res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [403, 'SWAP_WINDOW_CLOSED']);
  state.terms[0].scheduleSwapEnd = CLOSE_AT;

  state.onTransaction = once(() => { state.terms[0].isActive = false; });
  res = await complete(request._id);
  assert.deepEqual([res.statusCode, res.body.code], [404, 'NO_ACTIVE_TERM']);
  assert.equal(rowById(state, 'requests', request._id).status, 'OPEN');
  assert.deepEqual(pairOf(assignmentOf(state, VIEWER)), { groupNumber: 1, tutorialNumber: 1 });

  res = await complete(request._id, { receivedAt: null });
  assert.ok(res.forwarded instanceof Error);
  assert.equal(res.body, undefined);
});

test('an invalid ID or any request body is rejected before any database work', async (t) => {
  const { state, termReads } = fixture(t);
  const request = addRequester(state, 2, 1, [pref(1, 1)]);
  let res = await complete('not-an-id');
  assert.deepEqual([res.statusCode, res.body.code], [400, 'INVALID_ID']);
  for (const body of [{ extra: true }, { preferences: [pref(1)] }, { requestId: String(request._id) }]) {
    res = await complete(request._id, { body });
    assert.deepEqual([res.statusCode, res.body.code], [400, 'INVALID_REQUEST'], JSON.stringify(body));
  }
  assert.equal(termReads.mock.callCount(), 0);
  assert.equal(state.transactions, 0);
});

// ---------------------------------------------------------------- Route

function routeClient(t) {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'swap-completion-test-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const userId = String(oid(80));
  let user;
  t.mock.method(User, 'findById', () => query(() => user));
  const validToken = `Bearer ${jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET)}`;
  return (method, url, { role, isActive = true, authorization = validToken } = {}) => {
    user = role ? { _id: userId, role, isActive, tokenVersion: 0 } : null;
    const req = { method, url, body: {}, query: {}, headers: { 'x-received-at': '2020-01-10T12:00:00.000Z' }, get: () => authorization };
    return new Promise((resolve, reject) => {
      const res = response();
      res.json = function (payload) { this.body = payload; resolve({ res: this, req }); return this; };
      swapRequestRoutes.handle(req, res, (error) => (error ? reject(error) : resolve({ res: { statusCode: 404 }, req })));
    });
  };
}

test('only authenticated, active normal students reach POST /:id/complete, which uses the server receipt time', async (t) => {
  fixture(t);
  const request = routeClient(t);
  const url = `/${oid(50)}/complete`;
  assert.equal((await request('POST', url, { role: 'normal_student', authorization: '' })).res.statusCode, 401);
  assert.equal((await request('POST', url, { role: 'normal_student', authorization: 'Bearer invalid' })).res.statusCode, 401);
  assert.equal((await request('POST', url, { role: 'normal_student', isActive: false })).res.statusCode, 403);
  for (const role of ROLES.filter((entry) => entry !== 'normal_student')) {
    assert.equal((await request('POST', url, { role })).res.statusCode, 403, role);
  }
  // The client header claims a time inside the window; the real clock is after the 2020 window.
  const allowed = await request('POST', url, { role: 'normal_student' });
  assert.deepEqual([allowed.res.statusCode, allowed.res.body.code], [403, 'SWAP_WINDOW_CLOSED']);
  assert.ok(allowed.req.swapReceivedAt instanceof Date);
});

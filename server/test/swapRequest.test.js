import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import SwapRequest, { normalizePreferences, samePreferences, SWAP_CLOSE_REASON_MESSAGES } from '../models/swapRequestModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';
import Major from '../models/majorModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import User, { ROLES } from '../models/userModel.js';
import { CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { emptyDays } from '../config/generatedTimetable.js';
import { createSwapRequest, updateSwapRequest } from '../controllers/swapRequestController.js';
import { resolvePreferences } from '../controllers/swapRequestService.js';
import swapRequestRoutes from '../routes/swapRequestRoutes.js';

// Captured before any mock: the real query hooks check every swap request update the service makes.
const realSwapUpdateOne = SwapRequest.updateOne.bind(SwapRequest);

const oid =(number) => new mongoose.Types.ObjectId(number.toString(16).padStart(24, '0'));
const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);
// pref(g) without a tutorial builds a legacy lecture-only entry; new and edited preferences pass both.
const pref = (groupNumber, tutorialNumber = null) => ({ groupNumber, tutorialNumber });

const COURSE_A = { _id: oid(1), code: 'CSEN 101', name: 'Introduction to Computer Science', lectureHours: 2, tutorialHours: 2, labHours: 0, courseType: 'CORE' };
const COURSE_B = { _id: oid(4), code: 'CSEN 102', name: 'Another Course', lectureHours: 2, tutorialHours: 2, labHours: 0, courseType: 'CORE' };
const OFFERING_A = { _id: oid(2), course: COURSE_A };
const OFFERING_B = { _id: oid(3), course: COURSE_B };
const ROOM = { _id: oid(5), roomLocation: 'C1.101' };
const MAJOR = { _id: oid(6), name: 'Computer Science and Engineering' };
const TERM_ID = oid(7);
const OTHER_TERM_ID = oid(70);
const STUDENT = oid(8);
const OTHER_STUDENT = oid(9);
const ASSIGNMENT_ID = oid(40);
// The window is in the past, so the real clock is always after it: only the receipt time decides.
const OPEN_AT = new Date('2020-01-01T00:00:00.000Z');
const CLOSE_AT = new Date('2020-01-15T00:00:00.000Z');
const RECEIVED = new Date('2020-01-10T12:00:00.000Z');

function matches(row, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    const actual = row[key];
    if (expected && typeof expected === 'object' && '$in' in expected) return expected.$in.some((value) => same(value, actual));
    if (expected && typeof expected === 'object' && '$ne' in expected) return actual !== expected.$ne;
    return same(actual, expected);
  });
}

// Chainable, awaitable stand-in for a Mongoose query. The resolver sees whether lean() was used.
function query(resolve) {
  return {
    leanMode: false,
    select() { return this; },
    populate() { return this; },
    session(value) { this.sessionValue = value; return this; },
    lean() { this.leanMode = true; return this; },
    then(onFulfilled, onRejected) { return Promise.resolve().then(() => resolve(this)).then(onFulfilled, onRejected); },
  };
}

function template(id, groupNumber, tutorialNumber = null, { offering = OFFERING_A, publicationStatus = 'published' } = {}) {
  const row = { _id: oid(id), academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber,
    ...(tutorialNumber ? { tutorialNumber } : {}), publicationStatus, __v: 0, ...emptyDays() };
  const meeting = (componentType) => ({ courseOffering: offering._id, componentType, room: ROOM._id,
    instructor: { name: 'Dr. Teacher', instructorType: componentType === 'LECTURE' ? 'Lecturer' : 'TA Tutorial' } });
  if (tutorialNumber) row.sunday[0].everyWeek = meeting('TUTORIAL');
  else row.saturday[0].everyWeek = meeting('LECTURE');
  return row;
}

// Student at G1/T1. Eligible destinations: G1/T2, G1/T3, G2/T1, G2/T2, G3/T1.
// G2/T3 has a different course set; G3/T2 is unpublished.
function fixture(t) {
  const state = {
    terms: [{ _id: TERM_ID, name: 'Winter 2019', isActive: true, isArchived: false, scheduleSwapStart: OPEN_AT, scheduleSwapEnd: CLOSE_AT }],
    assignments: [{ _id: ASSIGNMENT_ID, student: STUDENT, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 }],
    lectures: [template(10, 1), template(20, 2), template(30, 3)],
    tutorials: [template(11, 1, 1), template(12, 1, 2), template(13, 1, 3), template(21, 2, 1), template(22, 2, 2),
      template(23, 2, 3, { offering: OFFERING_B }), template(31, 3, 1), template(32, 3, 2, { publicationStatus: 'draft' })],
    electives: [],
    declarations: [],
    offerings: [OFFERING_A, OFFERING_B],
    requests: new Map(),
    transactions: 0,
    clock: Date.parse('2020-02-01T00:00:00.000Z'),
    onTransaction: null,
    beforeSave: null,
    saveError: null,
    transientOnce: false,
    journal: null, // rows written by the running transaction, restored if it fails
  };
  // Undo only this transaction's own writes, as MongoDB does; concurrent writes made by hooks survive.
  const record = (id) => { if (state.journal && !state.journal.has(id)) state.journal.set(id, state.requests.get(id)); };
  const findAll = (key) => (filter) => query(() => state[key].filter((row) => matches(row, filter)));
  const findFirst = (key) => (filter) => query(() => state[key].find((row) => matches(row, filter)) ?? null);
  const termReads = t.mock.method(AcademicTerm, 'findOne', findFirst('terms'));
  t.mock.method(AcademicTerm, 'findById', (id) => query(() => state.terms.find((row) => same(row._id, id)) ?? null));
  t.mock.method(StudentSchedule, 'findOne', findFirst('assignments'));
  t.mock.method(ElectiveDeclaration, 'findOne', findFirst('declarations'));
  for (const [Model, key] of [[Lecture, 'lectures'], [Tutorial, 'tutorials'], [ElectiveSchedule, 'electives']]) {
    t.mock.method(Model, 'find', findAll(key));
    t.mock.method(Model, 'findOne', findFirst(key));
  }
  t.mock.method(CourseOffering, 'find', findAll('offerings'));
  t.mock.method(Room, 'find', () => query(() => [ROOM]));
  t.mock.method(Major, 'find', () => query(() => [MAJOR]));

  // #35 must never change assignments, templates or declarations.
  const forbidden = [];
  for (const Model of [StudentSchedule, Lecture, Tutorial, ElectiveSchedule, ElectiveDeclaration]) {
    for (const method of ['create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'bulkWrite']) {
      forbidden.push(t.mock.method(Model, method, () => { throw new Error(`${Model.modelName}.${method} must not be called by #35`); }));
    }
    forbidden.push(t.mock.method(Model.prototype, 'save', async () => { throw new Error(`${Model.modelName}.save must not be called by #35`); }));
  }
  t.after(() => assert.ok(forbidden.every((method) => method.mock.callCount() === 0), 'Schedule data was written during #35'));

  const session = {
    withTransaction: t.mock.fn(async (work, options) => {
      assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      state.transactions += 1;
      await state.onTransaction?.(state.transactions);
      if (state.transientOnce) {
        // Simulates a driver retry: the first attempt's writes are rolled back.
        state.transientOnce = false;
        const snapshot = new Map([...state.requests].map(([id, row]) => [id, { ...row }]));
        await work();
        state.requests = snapshot;
      }
      state.journal = new Map();
      try {
        return await work();
      } catch (error) {
        for (const [id, previous] of state.journal) { if (previous) state.requests.set(id, previous); else state.requests.delete(id); }
        throw error;
      } finally { state.journal = null; }
    }),
    endSession: t.mock.fn(async () => {}),
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => OfferingTermLock);
  const locks = t.mock.method(OfferingTermLock, 'updateOne', async (filter, update, options) => {
    if (update.$inc) assert.equal(options.session, session);
    return { matchedCount: 1 };
  });

  const init = t.mock.method(SwapRequest, 'init', async () => SwapRequest);
  t.mock.method(SwapRequest, 'exists', (filter) => query(() => {
    const row = [...state.requests.values()].find((entry) => matches(entry, filter));
    return row ? { _id: row._id } : null;
  }));
  t.mock.method(SwapRequest, 'findOne', (filter) => query((current) => {
    const row = [...state.requests.values()].find((entry) => matches(entry, filter));
    if (!row) return null;
    return current.leanMode ? { ...row } : SwapRequest.hydrate({ ...row });
  }));
  // The #38 expiry pass: the student's OPEN requests, and conditional OPEN -> EXPIRED updates.
  t.mock.method(SwapRequest, 'find', (filter) => query(() => [...state.requests.values()].filter((row) => matches(row, filter)).map((row) => ({ ...row }))));
  const swapUpdates = t.mock.method(SwapRequest, 'updateOne', async (filter, update, options) => {
    assert.equal(options?.session, session);
    await realSwapUpdateOne({ ...filter }, { $set: { ...update.$set } }).exec().catch((error) => {
      if (error?.code === 'SWAP_LIFECYCLE_VIOLATION' || error?.name === 'ValidationError') throw error;
    });
    const row = [...state.requests.values()].find((entry) => matches(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    record(String(row._id));
    state.requests.set(String(row._id), { ...row, ...update.$set, __v: (row.__v ?? 0) + 1 });
    return { matchedCount: 1, modifiedCount: 1 };
  });
  const saves = t.mock.method(SwapRequest.prototype, 'save', async function (options) {
    assert.equal(options?.session, session);
    await state.beforeSave?.(this);
    await this.validate();
    if (state.saveError) throw state.saveError;
    const id = String(this._id);
    const stored = state.requests.get(id);
    if (!this.isNew && (!stored || stored.__v !== (this.__v ?? 0))) {
      throw Object.assign(new Error('No matching document found'), { name: 'VersionError' });
    }
    if (this.status === 'OPEN' && [...state.requests.values()].some((row) => String(row._id) !== id && row.status === 'OPEN'
      && same(row.student, this.student) && same(row.academicTerm, this.academicTerm))) {
      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    }
    state.clock += 1000;
    const now = new Date(state.clock);
    record(id);
    state.requests.set(id, { ...this.toObject(), __v: this.isNew ? 0 : (this.__v ?? 0) + 1, createdAt: stored?.createdAt ?? now, updatedAt: now });
    return this;
  });
  return { state, session, locks, saves, init, termReads, swapUpdates };
}

function storedRequest(state, overrides = {}) {
  const document = new SwapRequest({
    student: STUDENT, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: ASSIGNMENT_ID, groupNumber: 1, tutorialNumber: 1 },
    courseCodes: ['CSEN 101'], preferences: [pref(2, 1), pref(3, 1)], submittedAt: OPEN_AT,
  });
  const updated = new Date('2020-01-02T00:00:00.000Z');
  const row = { ...document.toObject(), __v: 0, createdAt: updated, updatedAt: updated, ...overrides };
  state.requests.set(String(row._id), row);
  return row;
}

function response() {
  return { statusCode: 200, body: undefined, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
async function callController(handler, req) {
  const res = response();
  await handler(req, res, (error) => { res.forwarded = error; });
  return res;
}
const submit = (body, { receivedAt = RECEIVED, student = STUDENT, headers = {} } = {}) =>
  callController(createSwapRequest, { user: { _id: student }, body, headers, swapReceivedAt: receivedAt });
const edit = (id, body, { receivedAt = RECEIVED, student = STUDENT } = {}) =>
  callController(updateSwapRequest, { user: { _id: student }, params: { id: String(id) }, body, swapReceivedAt: receivedAt });
const summary = (preferences) => preferences.map((entry) => [entry.groupNumber, entry.tutorialNumber, entry.eligibleTutorials.map((row) => row.tutorialNumber)]);
const storedRows = (state) => [...state.requests.values()];

// ---------------------------------------------------------------- Model

test('normalizePreferences removes duplicates, lets "any tutorial" override its group, and sorts', () => {
  assert.deepEqual(normalizePreferences([pref(2, 1), pref(2), pref(2, 3)]), [pref(2)]);
  assert.deepEqual(normalizePreferences([pref(3, 2), pref(3, 2)]), [pref(3, 2)]);
  assert.deepEqual(normalizePreferences([pref(3, 2), pref(3, 1)]), [pref(3, 1), pref(3, 2)]);
  assert.deepEqual(normalizePreferences([pref(3, 2), { groupNumber: 2 }, pref(1, 3)]), [pref(1, 3), pref(2), pref(3, 2)]);
  assert.equal(samePreferences([pref(3), pref(2), pref(2, 1)], [pref(2), pref(3)]), true);
  assert.equal(samePreferences([pref(2)], [pref(2, 1)]), false);
});

test('the model stores only normalized preferences and rejects invalid documents', async () => {
  const valid = () => ({ student: STUDENT, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: ASSIGNMENT_ID, groupNumber: 1, tutorialNumber: 1 },
    courseCodes: ['CSEN 101'], preferences: [pref(2, 1), pref(2, 2), pref(3, 2), pref(3, 2)], submittedAt: RECEIVED });
  const document = new SwapRequest(valid());
  await document.validate();
  assert.deepEqual(document.toObject().preferences, [pref(2, 1), pref(2, 2), pref(3, 2)]);
  assert.equal(document.status, 'OPEN');
  assert.equal(document.lastEditedAt, null);
  assert.throws(() => new SwapRequest({ ...valid(), extra: true }), /not in schema/);
  for (const courseCodes of [[], [''], ['   '], ['CSEN 101', 'CSEN 101'], ['CSEN 101', ' CSEN 101 ']]) {
    await assert.rejects(new SwapRequest({ ...valid(), courseCodes }).validate(), JSON.stringify(courseCodes));
  }
  for (const preferences of [[], [pref(1, 1)], [pref(0)], [pref(2, 1.5)], [{ tutorialNumber: 1 }], [pref(2)], [pref(2, 1), pref(3)]]) {
    await assert.rejects(new SwapRequest({ ...valid(), preferences }).validate(), JSON.stringify(preferences));
  }
  await assert.rejects(new SwapRequest({ ...valid(), status: 'COMPLETED', closedAt: RECEIVED }).validate(), /must be open/);
  await assert.rejects(new SwapRequest({ ...valid(), closedAt: RECEIVED }).validate(), /cannot have closing details/);
  await assert.rejects(new SwapRequest({ ...valid(), status: 'ARCHIVED' }).validate());
});

test('closed requests are final when saved as documents, and identity fields are immutable', async () => {
  const base = new SwapRequest({ student: STUDENT, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: ASSIGNMENT_ID, groupNumber: 1, tutorialNumber: 1 },
    courseCodes: ['CSEN 101'], preferences: [pref(2)], submittedAt: RECEIVED }).toObject();
  const closed = (status, extra = {}) => SwapRequest.hydrate({ ...base, __v: 0, status, closedAt: RECEIVED, ...extra });
  for (const document of [closed('COMPLETED'), closed('WITHDRAWN'), closed('EXPIRED', { closeReason: 'ASSIGNMENT_CHANGED' })]) {
    await document.validate();
    document.status = 'OPEN';
    await assert.rejects(document.validate(), /cannot be changed|closing details/);
  }
  const preferenceEdit = closed('COMPLETED');
  preferenceEdit.preferences = [pref(3, 1)];
  await assert.rejects(preferenceEdit.validate(), /cannot be changed/);
  await assert.rejects(closed('EXPIRED').validate(), /requires a reason/);
  await assert.rejects(closed('COMPLETED', { closeReason: 'ASSIGNMENT_CHANGED' }).validate(), /Only expired/);
  await assert.rejects(SwapRequest.hydrate({ ...base, __v: 0, status: 'WITHDRAWN' }).validate(), /closing time/);
  const open = SwapRequest.hydrate({ ...base, __v: 0 });
  for (const [path, value] of [['student', OTHER_STUDENT], ['academicTerm', OTHER_TERM_ID], ['submittedAt', CLOSE_AT]]) {
    try { open[path] = value; } catch { /* strict mode may throw instead of ignoring the change */ }
    assert.equal(String(open[path]), String(base[path]), path);
  }
});

test('the model defines the one-open-request partial unique index and the #36 lookup index', () => {
  const indexes = SwapRequest.schema.indexes();
  const unique = indexes.find(([, options]) => options.name === 'one_open_swap_request_per_term');
  assert.deepEqual(unique[0], { student: 1, academicTerm: 1 });
  assert.equal(unique[1].unique, true);
  assert.deepEqual(unique[1].partialFilterExpression, { status: 'OPEN' });
  assert.ok(indexes.some(([fields]) => fields['preferences.groupNumber'] === 1 && fields.status === 1 && fields.academicTerm === 1));
});

// Query middleware runs before the (disabled) database call, so lifecycle violations
// reject with SWAP_LIFECYCLE_VIOLATION while allowed updates fail later for lack of a connection.
const isLifecycleViolation = (error) => error?.code === 'SWAP_LIFECYCLE_VIOLATION';

test('query updates may only close OPEN requests, and replace/bulk/delete operations are refused', async () => {
  const id = oid(99);
  const closing = SwapRequest.updateOne({ _id: id, status: 'OPEN' }, { $set: { status: 'COMPLETED', closedAt: RECEIVED } });
  await assert.rejects(closing.exec(), (error) => !isLifecycleViolation(error));
  assert.equal(closing.getUpdate().$inc.__v, 1);
  assert.equal(closing.getOptions().runValidators, true);
  const expiring = SwapRequest.updateMany({ academicTerm: TERM_ID, status: { $eq: 'OPEN' } },
    { $set: { status: 'EXPIRED', closedAt: RECEIVED, closeReason: 'SWAP_WINDOW_CLOSED' } });
  await assert.rejects(expiring.exec(), (error) => !isLifecycleViolation(error));

  const violations = [
    () => SwapRequest.updateOne({ _id: id }, { $set: { status: 'WITHDRAWN', closedAt: RECEIVED } }),
    () => SwapRequest.updateOne({ _id: id, status: 'COMPLETED' }, { $set: { status: 'OPEN', closedAt: RECEIVED } }),
    () => SwapRequest.updateOne({ _id: id, status: 'OPEN' }, { $set: { status: 'OPEN' } }),
    () => SwapRequest.updateOne({ _id: id, status: 'OPEN' }, { $set: { preferences: [pref(2)] } }),
    () => SwapRequest.updateOne({ _id: id, status: 'OPEN' }, { $set: { status: 'COMPLETED' } }),
    () => SwapRequest.updateOne({ _id: id, status: 'OPEN' }, { $set: { status: 'EXPIRED', closedAt: RECEIVED } }),
    () => SwapRequest.updateOne({ _id: id, status: 'OPEN' }, { $set: { status: 'COMPLETED', closedAt: RECEIVED, closeReason: 'ASSIGNMENT_CHANGED' } }),
    () => SwapRequest.updateOne({ _id: id, status: 'OPEN' }, { $set: { closedAt: RECEIVED } }),
    () => SwapRequest.updateOne({ _id: id, status: 'OPEN' }, { $set: { status: 'WITHDRAWN', closedAt: RECEIVED } }, { upsert: true }),
    () => SwapRequest.findOneAndUpdate({ _id: id }, { status: 'OPEN' }),
    () => SwapRequest.replaceOne({ _id: id }, {}),
    () => SwapRequest.findOneAndReplace({ _id: id }, {}),
    () => SwapRequest.bulkWrite([{ updateOne: { filter: { _id: id }, update: { $set: { status: 'OPEN' } } } }]),
    () => SwapRequest.deleteOne({ _id: id }),
    () => SwapRequest.deleteMany({}),
    () => SwapRequest.findOneAndDelete({ _id: id }),
    () => SwapRequest.hydrate({ _id: id, status: 'WITHDRAWN', __v: 0 }).deleteOne(),
  ];
  for (const [index, operation] of violations.entries()) {
    await assert.rejects(async () => operation(), isLifecycleViolation, `violation ${index}`);
  }
  // Mongoose may refuse pipeline updates itself before the hook runs; either refusal is acceptable.
  await assert.rejects(async () => SwapRequest.updateOne({ _id: id, status: 'OPEN' }, [{ $set: { status: 'WITHDRAWN' } }]),
    (error) => isLifecycleViolation(error) || /pipeline/i.test(error.message));
});

test('new and edited lecture-only preferences are rejected, while unchanged legacy records stay valid', async () => {
  const fields = { student: STUDENT, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: ASSIGNMENT_ID, groupNumber: 1, tutorialNumber: 1 },
    courseCodes: ['CSEN 101'], submittedAt: RECEIVED };
  for (const preferences of [[pref(2)], [{ groupNumber: 2 }], [pref(2, 1), pref(3)]]) {
    await assert.rejects(new SwapRequest({ ...fields, preferences }).validate(), /must include a tutorial/, JSON.stringify(preferences));
  }
  // A stored legacy row, built without validation and loaded as an existing document.
  const legacyRow = { ...new SwapRequest({ ...fields, preferences: [pref(2), pref(3)] }).toObject(), __v: 0 };
  const unchanged = SwapRequest.hydrate({ ...legacyRow });
  await unchanged.validate();
  assert.equal(unchanged.isModified('preferences'), false);
  assert.deepEqual(unchanged.toObject().preferences, [pref(2), pref(3)]);
  const fixed = SwapRequest.hydrate({ ...legacyRow });
  fixed.preferences = [pref(2, 1)];
  await fixed.validate();
  assert.deepEqual(fixed.toObject().preferences, [pref(2, 1)]);
  const stillLegacy = SwapRequest.hydrate({ ...legacyRow });
  stillLegacy.preferences = [pref(3)];
  await assert.rejects(stillLegacy.validate(), /must include a tutorial/);
  // Status changes use updateOne, which never runs pre('validate'): only the missing connection fails it.
  const closing = SwapRequest.updateOne({ _id: legacyRow._id, status: 'OPEN' }, { $set: { status: 'WITHDRAWN', closedAt: RECEIVED } });
  await assert.rejects(closing.exec(), (error) => !isLifecycleViolation(error) && error?.name !== 'ValidationError');
});

// ---------------------------------------------------------------- POST: valid requests

test('an exact group and tutorial preference creates an OPEN request from the student\'s real assignment', async (t) => {
  const { state, locks, session } = fixture(t);
  const res = await submit({ preferences: [pref(3, 1)] });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const { request } = res.body;
  assert.equal(request.status, 'OPEN');
  assert.deepEqual(request.originalAssignment, { groupNumber: 1, tutorialNumber: 1 });
  assert.deepEqual(summary(request.preferences), [[3, 1, [1]]]);
  assert.equal(request.preferences[0].eligibleTutorials[0].schedule.length, 1);
  assert.deepEqual(request.term, { _id: String(TERM_ID), name: 'Winter 2019' });
  assert.deepEqual(request.currentSchedule.map((row) => row.courseCode), ['CSEN 101']);
  assert.equal(request.slots.length, 5);
  assert.equal(request.submittedAt.getTime(), RECEIVED.getTime());
  assert.equal(request.lastEditedAt, null);
  assert.deepEqual(Object.keys(request).sort(),
    ['_id', 'currentSchedule', 'lastEditedAt', 'originalAssignment', 'preferences', 'slots', 'status', 'submittedAt', 'term']);

  const [stored] = storedRows(state);
  assert.equal(String(stored._id), request._id);
  assert.ok(same(stored.student, STUDENT) && same(stored.academicTerm, TERM_ID) && same(stored.major, MAJOR._id));
  assert.ok(same(stored.originalAssignment.studentSchedule, ASSIGNMENT_ID));
  assert.deepEqual(stored.courseCodes, ['CSEN 101']);
  assert.deepEqual(stored.preferences, [pref(3, 1)]);
  const lockIds = new Set(locks.mock.calls.map(({ arguments: args }) => String(args[0]._id)));
  assert.ok(lockIds.has(String(TERM_ID)) && lockIds.has(CURRICULUM_LOCK_ID));
  assert.equal(session.endSession.mock.callCount(), session.withTransaction.mock.callCount());
});

test('specific, multiple and duplicate preferences are validated and stored normalized', async (t) => {
  const { state } = fixture(t);
  const specific = await submit({ preferences: [pref(2, 2)] });
  assert.equal(specific.statusCode, 201);
  assert.deepEqual(summary(specific.body.request.preferences), [[2, 2, [2]]]);
  state.requests.clear();

  const mixed = await submit({ preferences: [pref(3, 1), pref(2, 2), pref(2, 1), pref(2, 2), pref(1, 3)] });
  assert.equal(mixed.statusCode, 201, JSON.stringify(mixed.body));
  assert.deepEqual(summary(mixed.body.request.preferences), [[1, 3, [3]], [2, 1, [1]], [2, 2, [2]], [3, 1, [1]]]);
  assert.deepEqual(storedRows(state)[0].preferences, [pref(1, 3), pref(2, 1), pref(2, 2), pref(3, 1)]);
  state.requests.clear();

  const multipleSpecific = await submit({ preferences: [pref(2, 2), pref(2, 1)] });
  assert.deepEqual(storedRows(state)[0].preferences, [pref(2, 1), pref(2, 2)]);
  assert.equal(multipleSpecific.statusCode, 201);
  state.requests.clear();

  // No business limit: 100 entries are accepted and collapse to one stored preference.
  const many = await submit({ preferences: Array.from({ length: 100 }, () => pref(2, 1)) });
  assert.equal(many.statusCode, 201);
  assert.deepEqual(storedRows(state)[0].preferences, [pref(2, 1)]);
});

test('same-lecture-group swaps allow other tutorials and exclude the current one', async (t) => {
  const { state } = fixture(t);
  const several = await submit({ preferences: [pref(1, 2), pref(1, 3)] });
  assert.equal(several.statusCode, 201);
  assert.deepEqual(summary(several.body.request.preferences), [[1, 2, [2]], [1, 3, [3]]]);
  state.requests.clear();
  const specific = await submit({ preferences: [pref(1, 2)] });
  assert.equal(specific.statusCode, 201);
  assert.deepEqual(summary(specific.body.request.preferences), [[1, 2, [2]]]);
});

// ---------------------------------------------------------------- POST: rejections

test('selecting the exact current group and tutorial returns 400, alone or beside other pairs', async (t) => {
  const { state, saves } = fixture(t);
  for (const preferences of [[pref(1, 1)], [pref(1, 2), pref(1, 1)], [pref(2, 1), pref(1, 1)]]) {
    const res = await submit({ preferences });
    assert.equal(res.statusCode, 400, JSON.stringify(preferences));
    assert.equal(res.body.code, 'CURRENT_ASSIGNMENT_SELECTED');
  }
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(state.requests.size, 0);
});

test('ineligible destinations return 400 listing only the ineligible preferences', async (t) => {
  const { state, saves } = fixture(t);
  for (const [preferences, ineligible] of [
    [[pref(2, 3)], [pref(2, 3)]], // different course set
    [[pref(3, 2)], [pref(3, 2)]], // unpublished tutorial
    [[pref(9, 1)], [pref(9, 1)]], // group does not exist
    [[pref(2, 1), pref(2, 3), pref(9, 1)], [pref(2, 3), pref(9, 1)]],
  ]) {
    const res = await submit({ preferences });
    assert.equal(res.statusCode, 400, JSON.stringify(preferences));
    assert.equal(res.body.code, 'INELIGIBLE_PREFERENCE');
    assert.deepEqual(res.body.preferences, ineligible);
  }
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(state.requests.size, 0);
});

test('malformed, lecture-only, empty, oversized and protected-field bodies return 400 before any database work', async (t) => {
  const { state, init, termReads, saves, swapUpdates } = fixture(t);
  const valid = [pref(2, 1)];
  for (const body of [
    undefined, {}, { preferences: [] }, { preferences: {} }, { preferences: [null] },
    { preferences: [{ groupNumber: '2', tutorialNumber: 1 }] }, { preferences: [{ groupNumber: 0, tutorialNumber: 1 }] },
    { preferences: [{ groupNumber: -1, tutorialNumber: 1 }] }, { preferences: [{ groupNumber: 1.5, tutorialNumber: 1 }] },
    { preferences: [{ tutorialNumber: 1 }] }, { preferences: [{ groupNumber: 2, tutorialNumber: 0 }] },
    { preferences: [{ groupNumber: 2, tutorialNumber: '1' }] }, { preferences: [{ groupNumber: 2, tutorialNumber: 1, extra: true }] },
    // Lecture-only preferences: tutorial missing, null, or missing from one entry of a list.
    { preferences: [{ groupNumber: 2 }] }, { preferences: [pref(2)] }, { preferences: [pref(2, 1), { groupNumber: 3 }] },
    { preferences: Array.from({ length: 101 }, () => pref(2, 1)) },
    { preferences: valid, status: 'OPEN' }, { preferences: valid, originalAssignment: { groupNumber: 2, tutorialNumber: 1 } },
    { preferences: valid, student: String(OTHER_STUDENT) }, { preferences: valid, academicTerm: String(TERM_ID) },
    { preferences: valid, submittedAt: RECEIVED.toISOString() }, { preferences: valid, courseCodes: ['CSEN 101'] },
  ]) {
    const res = await submit(body);
    assert.equal(res.statusCode, 400, JSON.stringify(body)?.slice(0, 80));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal(init.mock.callCount(), 0);
  assert.equal(termReads.mock.callCount(), 0);
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(swapUpdates.mock.callCount(), 0);
  assert.equal(state.requests.size, 0);
});

test('the service also rejects a preference without a tutorial when called directly', () => {
  const context = { assignment: { groupNumber: 1, tutorialNumber: 1 },
    pairs: [{ groupNumber: 2, tutorialNumber: 1, schedule: [] }], courseCodes: ['CSEN 101'] };
  for (const preferences of [[pref(2)], [{ groupNumber: 2 }], [pref(2, 1), pref(3)]]) {
    assert.throws(() => resolvePreferences(preferences, context),
      (error) => error.status === 400 && error.code === 'INVALID_REQUEST', JSON.stringify(preferences));
  }
  assert.deepEqual(resolvePreferences([pref(2, 1)], context).preferences, [pref(2, 1)]);
});

test('missing term, assignment, processed schedule or eligible destinations are reported', async (t) => {
  const { state, saves } = fixture(t);
  state.terms[0].isActive = false;
  let res = await submit({ preferences: [pref(2, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [404, 'NO_ACTIVE_TERM']);
  state.terms[0].isActive = true;

  const assignments = state.assignments;
  state.assignments = [];
  res = await submit({ preferences: [pref(2, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [404, 'NO_ASSIGNED_SCHEDULE']);
  state.assignments = assignments;

  state.tutorials[0].publicationStatus = 'draft';
  res = await submit({ preferences: [pref(2, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SCHEDULE_NOT_PROCESSED']);
  state.tutorials[0].publicationStatus = 'published';

  const lectures = state.lectures;
  state.lectures = lectures.filter((row) => row.groupNumber !== 1);
  res = await submit({ preferences: [pref(2, 1)] });
  assert.equal(res.statusCode, 409); // incomplete assigned template (readAssignedSchedule)
  state.lectures = lectures;

  state.lectures = lectures.filter((row) => row.groupNumber === 1);
  state.tutorials = state.tutorials.filter((row) => row.groupNumber === 1 && row.tutorialNumber === 1);
  res = await submit({ preferences: [pref(2, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [409, 'NO_ELIGIBLE_DESTINATIONS']);
  assert.equal(saves.mock.callCount(), 0);
});

// ---------------------------------------------------------------- Window and receipt time

test('the swap window opens inclusively and closes exclusively, using only the server receipt time', async (t) => {
  const { state } = fixture(t);
  for (const [receivedAt, status, code] of [
    [new Date(OPEN_AT.getTime() - 1), 403, 'SWAP_WINDOW_NOT_OPEN'],
    [OPEN_AT, 201, undefined],
    [new Date(CLOSE_AT.getTime() - 1), 201, undefined],
    [CLOSE_AT, 403, 'SWAP_WINDOW_CLOSED'],
  ]) {
    state.requests.clear();
    const res = await submit({ preferences: [pref(2, 1)] }, { receivedAt });
    assert.equal(res.statusCode, status, receivedAt.toISOString());
    assert.equal(res.body.code, code);
    if (status === 201) assert.equal(res.body.request.submittedAt.getTime(), receivedAt.getTime());
    if (code === 'SWAP_WINDOW_CLOSED') assert.equal(res.body.error, SWAP_CLOSE_REASON_MESSAGES.SWAP_WINDOW_CLOSED);
  }
});

test('a request received before the deadline succeeds even though it is saved later', async (t) => {
  const { state } = fixture(t);
  const receivedAt = new Date(CLOSE_AT.getTime() - 1);
  // Saving takes place in the mocked future (state.clock is after the window).
  state.transientOnce = true;
  const res = await submit({ preferences: [pref(2, 1)] }, { receivedAt });
  assert.equal(res.statusCode, 201);
  assert.equal(storedRows(state)[0].submittedAt.getTime(), receivedAt.getTime());
  assert.ok(storedRows(state)[0].updatedAt > CLOSE_AT);
});

test('the receipt time is checked against the window configured when the transaction runs', async (t) => {
  const { state, saves } = fixture(t);
  state.onTransaction = () => { state.terms[0] = { ...state.terms[0], scheduleSwapEnd: new Date(RECEIVED.getTime() - 1) }; };
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [403, 'SWAP_WINDOW_CLOSED']);
  assert.equal(saves.mock.callCount(), 0);
});

test('client timestamps are never used, and a missing server receipt time is a server error', async (t) => {
  const { state } = fixture(t);
  const res = await submit({ preferences: [pref(2, 1)] }, { headers: { 'x-received-at': '2019-12-01T00:00:00.000Z', date: 'Sun, 01 Dec 2019 00:00:00 GMT' } });
  assert.equal(res.statusCode, 201);
  assert.equal(storedRows(state)[0].submittedAt.getTime(), RECEIVED.getTime());
  for (const handler of [createSwapRequest, updateSwapRequest]) {
    const missing = await callController(handler, { user: { _id: STUDENT }, params: { id: String(oid(50)) }, body: { preferences: [pref(2, 1)] } });
    assert.ok(missing.forwarded instanceof Error);
    assert.equal(missing.body, undefined);
  }
});

// ---------------------------------------------------------------- One OPEN request per term

test('a second submission while an OPEN request exists returns 409 with the existing request ID', async (t) => {
  const { state, saves } = fixture(t);
  const first = await submit({ preferences: [pref(2, 1)] });
  assert.equal(first.statusCode, 201);
  const second = await submit({ preferences: [pref(3, 1)] });
  assert.deepEqual([second.statusCode, second.body.code], [409, 'ACTIVE_SWAP_REQUEST_EXISTS']);
  assert.equal(second.body.requestId, first.body.request._id);
  assert.equal(saves.mock.callCount(), 1);
  assert.equal(state.requests.size, 1);
});

test('closed requests and OPEN requests in other terms do not block a new submission', async (t) => {
  const { state } = fixture(t);
  storedRequest(state, { status: 'WITHDRAWN', closedAt: OPEN_AT });
  storedRequest(state, { status: 'COMPLETED', closedAt: OPEN_AT });
  storedRequest(state, { status: 'EXPIRED', closedAt: OPEN_AT, closeReason: 'ASSIGNMENT_CHANGED' });
  const oldTerm = storedRequest(state, { academicTerm: OTHER_TERM_ID });
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.equal(res.statusCode, 201);
  assert.equal(state.requests.size, 5);
  // #38: the old-term request is persisted as EXPIRED; the closed ones are untouched.
  const expired = state.requests.get(String(oldTerm._id));
  assert.deepEqual([expired.status, expired.closeReason, expired.closedAt.getTime()], ['EXPIRED', 'SWAP_WINDOW_CLOSED', RECEIVED.getTime()]);
  assert.deepEqual(storedRows(state).filter((row) => row.closeReason === 'ASSIGNMENT_CHANGED').length, 1);
});

test('a concurrent duplicate caught by the unique index aborts the transaction and returns 409', async (t) => {
  const { state, session } = fixture(t);
  let competing;
  state.beforeSave = () => { if (!competing) competing = storedRequest(state); };
  const res = await submit({ preferences: [pref(3, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [409, 'ACTIVE_SWAP_REQUEST_EXISTS']);
  assert.deepEqual(storedRows(state).map((row) => String(row._id)), [String(competing._id)]);
  assert.equal(session.endSession.mock.callCount(), session.withTransaction.mock.callCount());
});

test('an unexpected save failure is forwarded without a success response', async (t) => {
  const { state, session } = fixture(t);
  state.saveError = new Error('simulated write failure');
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.equal(res.forwarded, state.saveError);
  assert.equal(res.body, undefined);
  assert.equal(state.requests.size, 0);
  assert.equal(session.endSession.mock.callCount(), session.withTransaction.mock.callCount());
});

// ---------------------------------------------------------------- Changes during processing

test('an assignment change during processing is detected and eligibility is recomputed', async (t) => {
  const { state, session } = fixture(t);
  state.onTransaction = (attempt) => { if (attempt === 1) state.assignments[0].tutorialNumber = 2; };
  const res = await submit({ preferences: [pref(1, 3)] });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(res.body.request.originalAssignment, { groupNumber: 1, tutorialNumber: 2 });
  assert.equal(storedRows(state)[0].originalAssignment.tutorialNumber, 2);
  assert.equal(session.withTransaction.mock.callCount(), 2);
});

test('a recomputation after an assignment change applies the new rules', async (t) => {
  const { state, saves } = fixture(t);
  state.onTransaction = (attempt) => { if (attempt === 1) state.assignments[0].tutorialNumber = 3; };
  const res = await submit({ preferences: [pref(1, 3)] });
  assert.deepEqual([res.statusCode, res.body.code], [400, 'CURRENT_ASSIGNMENT_SELECTED']);
  assert.equal(saves.mock.callCount(), 0);
});

test('elective declaration and template changes trigger a retry with the same receipt time', async (t) => {
  const { state, session } = fixture(t);
  state.onTransaction = (attempt) => {
    if (attempt === 1) state.declarations.push({ _id: oid(60), student: STUDENT, academicTerm: TERM_ID, selections: [], revision: 0, __v: 0 });
  };
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.equal(res.statusCode, 201);
  assert.equal(session.withTransaction.mock.callCount(), 2);
  assert.equal(res.body.request.submittedAt.getTime(), RECEIVED.getTime());
});

test('eligibility that keeps changing fails with 409 after three attempts and saves nothing', async (t) => {
  const { state, session, saves } = fixture(t);
  state.onTransaction = () => { state.tutorials[3].__v += 1; };
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SCHEDULE_CHANGED']);
  assert.equal(session.withTransaction.mock.callCount(), 3);
  assert.equal(saves.mock.callCount(), 0);
});

test('a term deactivated during processing is re-read and reported', async (t) => {
  const { state } = fixture(t);
  state.onTransaction = () => { state.terms[0].isActive = false; };
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [404, 'NO_ACTIVE_TERM']);
});

test('a transient transaction retry stores exactly one request', async (t) => {
  const { state } = fixture(t);
  state.transientOnce = true;
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.equal(res.statusCode, 201);
  assert.equal(state.requests.size, 1);
  assert.equal(String(storedRows(state)[0]._id), res.body.request._id);
});

// ---------------------------------------------------------------- #38 expiry on submission

const staleAssignment = { studentSchedule: ASSIGNMENT_ID, groupNumber: 1, tutorialNumber: 2 };

test('a stale OPEN request is expired and committed, then a new request is created', async (t) => {
  const { state, session } = fixture(t);
  const stale = storedRequest(state, { originalAssignment: staleAssignment });
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  const old = state.requests.get(String(stale._id));
  assert.deepEqual([old.status, old.closeReason, old.closedAt.getTime()], ['EXPIRED', 'ASSIGNMENT_CHANGED', RECEIVED.getTime()]);
  assert.deepEqual(storedRows(state).filter((row) => row.status === 'OPEN').map((row) => String(row._id)), [res.body.request._id]);
  assert.equal(session.withTransaction.mock.callCount(), 2); // the expiry pass, then the submission
});

test('a valid OPEN request still blocks a new submission with 409 and is not expired', async (t) => {
  const { state, swapUpdates } = fixture(t);
  const valid = storedRequest(state);
  const res = await submit({ preferences: [pref(3, 1)] });
  assert.deepEqual([res.statusCode, res.body.code, res.body.requestId], [409, 'ACTIVE_SWAP_REQUEST_EXISTS', String(valid._id)]);
  assert.equal(state.requests.get(String(valid._id)), valid);
  assert.equal(swapUpdates.mock.callCount(), 0);
});

test('an expiry committed by POST survives a later failed submission', async (t) => {
  const { state } = fixture(t);
  const stale = storedRequest(state, { originalAssignment: staleAssignment });
  const ineligible = await submit({ preferences: [pref(2, 3)] });
  assert.deepEqual([ineligible.statusCode, ineligible.body.code], [400, 'INELIGIBLE_PREFERENCE']);
  assert.equal(state.requests.get(String(stale._id)).status, 'EXPIRED');
  // A failure inside the submission transaction rolls back only that transaction.
  state.saveError = new Error('simulated write failure');
  const failed = await submit({ preferences: [pref(2, 1)] });
  assert.equal(failed.forwarded, state.saveError);
  assert.equal(state.requests.get(String(stale._id)).status, 'EXPIRED');
  assert.equal(state.requests.size, 1);
});

test('a POST after the deadline expires the OPEN request but still creates nothing', async (t) => {
  const { state, saves } = fixture(t);
  const open = storedRequest(state);
  const res = await submit({ preferences: [pref(2, 1)] }, { receivedAt: CLOSE_AT });
  assert.deepEqual([res.statusCode, res.body.code], [403, 'SWAP_WINDOW_CLOSED']);
  const expired = state.requests.get(String(open._id));
  assert.deepEqual([expired.status, expired.closeReason], ['EXPIRED', 'SWAP_WINDOW_CLOSED']);
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(state.requests.size, 1);
});

test('a request that becomes stale during a POST is expired on the retry before the new one is created', async (t) => {
  const { state } = fixture(t);
  const open = storedRequest(state);
  state.onTransaction = (attempt) => { if (attempt === 1) state.assignments[0].tutorialNumber = 2; };
  const res = await submit({ preferences: [pref(2, 1)] });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(res.body.request.originalAssignment, { groupNumber: 1, tutorialNumber: 2 });
  const old = state.requests.get(String(open._id));
  assert.deepEqual([old.status, old.closeReason], ['EXPIRED', 'ASSIGNMENT_CHANGED']);
});

// ---------------------------------------------------------------- PATCH

test('PATCH replaces the whole preference list and records the edit time only', async (t) => {
  const { state } = fixture(t);
  const stored = storedRequest(state);
  const res = await edit(stored._id, { preferences: [pref(1, 2)] });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.unchanged, false);
  assert.deepEqual(summary(res.body.request.preferences), [[1, 2, [2]]]);
  const saved = state.requests.get(String(stored._id));
  assert.deepEqual(saved.preferences, [pref(1, 2)]);
  assert.equal(saved.lastEditedAt.getTime(), RECEIVED.getTime());
  assert.equal(saved.submittedAt.getTime(), OPEN_AT.getTime());
  assert.deepEqual(saved.originalAssignment, stored.originalAssignment);
  assert.equal(saved.__v, 1);
  assert.ok(saved.updatedAt > stored.updatedAt);
});

test('an identical PATCH succeeds without saving or changing updatedAt', async (t) => {
  const { state, saves } = fixture(t);
  const stored = storedRequest(state);
  const res = await edit(stored._id, { preferences: [pref(3, 1), pref(2, 1), pref(2, 1)] });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.unchanged, true);
  assert.equal(saves.mock.callCount(), 0);
  // Every save replaces the stored row, so the same object proves nothing was written.
  const current = state.requests.get(String(stored._id));
  assert.equal(current, stored);
  assert.equal(current.__v, 0);
  assert.equal(current.updatedAt.getTime(), new Date('2020-01-02T00:00:00.000Z').getTime());
  assert.equal(current.lastEditedAt, null);
});

test('PATCH returns 404 for another student\'s or a missing request, before any other work', async (t) => {
  const { state, termReads } = fixture(t);
  const others = storedRequest(state, { student: OTHER_STUDENT });
  for (const id of [others._id, oid(77)]) {
    const res = await edit(id, { preferences: [pref(3, 1)] });
    assert.deepEqual([res.statusCode, res.body.code], [404, 'SWAP_REQUEST_NOT_FOUND']);
  }
  assert.equal(termReads.mock.callCount(), 0);
  assert.deepEqual(state.requests.get(String(others._id)).preferences, [pref(2, 1), pref(3, 1)]);
  const invalid = await edit('not-an-id', { preferences: [pref(3, 1)] });
  assert.deepEqual([invalid.statusCode, invalid.body.code], [400, 'INVALID_ID']);
});

test('PATCH refuses closed, other-term and stale requests', async (t) => {
  const { state, saves } = fixture(t);
  for (const overrides of [
    { status: 'COMPLETED', closedAt: OPEN_AT },
    { status: 'WITHDRAWN', closedAt: OPEN_AT },
    { status: 'EXPIRED', closedAt: OPEN_AT, closeReason: 'SWAP_WINDOW_CLOSED' },
    { academicTerm: OTHER_TERM_ID },
  ]) {
    state.requests.clear();
    const stored = storedRequest(state, overrides);
    const res = await edit(stored._id, { preferences: [pref(3, 1)] });
    assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_NOT_OPEN'], JSON.stringify(overrides));
    const after = state.requests.get(String(stored._id));
    if (overrides.status) assert.equal(after, stored); // closed requests are never rewritten
    else assert.deepEqual([after.status, after.closeReason], ['EXPIRED', 'SWAP_WINDOW_CLOSED']); // old term, now persisted
  }
  for (const originalAssignment of [
    { studentSchedule: ASSIGNMENT_ID, groupNumber: 1, tutorialNumber: 2 },
    { studentSchedule: ASSIGNMENT_ID, groupNumber: 2, tutorialNumber: 1 },
    { studentSchedule: oid(41), groupNumber: 1, tutorialNumber: 1 },
  ]) {
    state.requests.clear();
    const stored = storedRequest(state, { originalAssignment });
    const res = await edit(stored._id, { preferences: [pref(3, 1)] });
    assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_STALE']);
    assert.equal(res.body.error, SWAP_CLOSE_REASON_MESSAGES.ASSIGNMENT_CHANGED);
    const after = state.requests.get(String(stored._id));
    assert.deepEqual([after.status, after.closeReason, after.closedAt.getTime()], ['EXPIRED', 'ASSIGNMENT_CHANGED', RECEIVED.getTime()]);
  }
  assert.equal(saves.mock.callCount(), 0);
});

test('PATCH outside the window or with ineligible preferences leaves the request unchanged', async (t) => {
  const { state, saves } = fixture(t);
  const stored = storedRequest(state);
  const ineligible = await edit(stored._id, { preferences: [pref(2, 3)] });
  assert.deepEqual([ineligible.statusCode, ineligible.body.code], [400, 'INELIGIBLE_PREFERENCE']);
  const current = await edit(stored._id, { preferences: [pref(1, 1)] });
  assert.deepEqual([current.statusCode, current.body.code], [400, 'CURRENT_ASSIGNMENT_SELECTED']);
  for (const body of [{ preferences: [pref(3, 1)], status: 'COMPLETED' }, { preferences: [pref(3, 1)], originalAssignment: {} },
    { preferences: [] }, { preferences: [pref(3)] }]) {
    const res = await edit(stored._id, body);
    assert.deepEqual([res.statusCode, res.body.code], [400, 'INVALID_REQUEST']);
  }
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(state.requests.get(String(stored._id)), stored);
  assert.deepEqual(stored.preferences, [pref(2, 1), pref(3, 1)]);
  // #38: a PATCH after the deadline keeps its 403 and persists the expiry.
  const late = await edit(stored._id, { preferences: [pref(1, 2)] }, { receivedAt: CLOSE_AT });
  assert.deepEqual([late.statusCode, late.body.code], [403, 'SWAP_WINDOW_CLOSED']);
  const expired = state.requests.get(String(stored._id));
  assert.deepEqual([expired.status, expired.closeReason, expired.preferences], ['EXPIRED', 'SWAP_WINDOW_CLOSED', [pref(2, 1), pref(3, 1)]]);
});

test('a request closed concurrently during an edit is not overwritten', async (t) => {
  const { state } = fixture(t);
  const stored = storedRequest(state);
  state.beforeSave = () => {
    const row = state.requests.get(String(stored._id));
    state.requests.set(String(stored._id), { ...row, status: 'COMPLETED', closedAt: CLOSE_AT, __v: row.__v + 1 });
  };
  const res = await edit(stored._id, { preferences: [pref(1, 2)] });
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_CHANGED']);
  const saved = state.requests.get(String(stored._id));
  assert.equal(saved.status, 'COMPLETED');
  assert.deepEqual(saved.preferences, [pref(2, 1), pref(3, 1)]);
});

test('PATCH also recomputes eligibility when the assignment changes during processing', async (t) => {
  const { state } = fixture(t);
  const stored = storedRequest(state);
  state.onTransaction = (attempt) => { if (attempt === 1) state.assignments[0].tutorialNumber = 2; };
  const res = await edit(stored._id, { preferences: [pref(3, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SWAP_REQUEST_STALE']);
});

test('PATCH with no active term keeps 404 NO_ACTIVE_TERM and persists the expiry', async (t) => {
  const { state, locks } = fixture(t);
  const open = storedRequest(state);
  state.terms[0].isActive = false;
  const res = await edit(open._id, { preferences: [pref(3, 1)] });
  assert.deepEqual([res.statusCode, res.body.code], [404, 'NO_ACTIVE_TERM']);
  const expired = state.requests.get(String(open._id));
  assert.deepEqual([expired.status, expired.closeReason], ['EXPIRED', 'SWAP_WINDOW_CLOSED']);
  assert.ok(locks.mock.calls.every(({ arguments: [filter] }) => String(filter._id) === CURRICULUM_LOCK_ID));
});

test('PATCH requires a tutorial in every preference and writes nothing otherwise', async (t) => {
  const { state, saves, swapUpdates, termReads } = fixture(t);
  const stored = storedRequest(state);
  for (const body of [{ preferences: [{ groupNumber: 3 }] }, { preferences: [pref(3)] }, { preferences: [pref(3, 1), pref(2)] }]) {
    const res = await edit(stored._id, body);
    assert.deepEqual([res.statusCode, res.body.code], [400, 'INVALID_REQUEST'], JSON.stringify(body));
  }
  assert.equal(termReads.mock.callCount(), 0);
  assert.equal(saves.mock.callCount(), 0);
  assert.equal(swapUpdates.mock.callCount(), 0);
  assert.equal(state.requests.get(String(stored._id)), stored);
});

// ---------------------------------------------------------------- Legacy lecture-only requests

// Lecture-only only, and mixed: one entry without a tutorial expires the whole request.
const LEGACY_PREFERENCES = [[pref(2), pref(3)], [pref(2), pref(3, 1)]];

test('PATCH on a legacy lecture-only or mixed OPEN request expires it and returns 409 with the reason', async (t) => {
  const { state, saves } = fixture(t);
  for (const preferences of LEGACY_PREFERENCES) {
    state.requests.clear();
    const legacy = storedRequest(state, { preferences });
    // A lecture-only body is still refused by validation first, before any expiry or write.
    const lectureOnly = await edit(legacy._id, { preferences: [pref(3)] });
    assert.deepEqual([lectureOnly.statusCode, lectureOnly.body.code], [400, 'INVALID_REQUEST']);
    assert.equal(state.requests.get(String(legacy._id)), legacy);

    const res = await edit(legacy._id, { preferences: [pref(2, 2)] });
    assert.deepEqual([res.statusCode, res.body.code, res.body.closeReason], [409, 'SWAP_REQUEST_NOT_OPEN', 'TUTORIAL_SELECTION_REQUIRED'],
      JSON.stringify(preferences));
    assert.equal(res.body.error, SWAP_CLOSE_REASON_MESSAGES.TUTORIAL_SELECTION_REQUIRED);
    const after = state.requests.get(String(legacy._id));
    assert.deepEqual([after.status, after.closeReason, after.closedAt.getTime()], ['EXPIRED', 'TUTORIAL_SELECTION_REQUIRED', RECEIVED.getTime()]);
    // Kept for history, with its original preferences; the edit itself was never saved.
    assert.deepEqual(after.preferences, preferences);
    assert.equal(after.lastEditedAt, null);
    assert.deepEqual(after.originalAssignment, legacy.originalAssignment);
    assert.equal(after.__v, 1); // the single conditional expiry update
  }
  assert.equal(saves.mock.callCount(), 0);
});

test('POST expires a legacy lecture-only or mixed request and creates the new exact-pair request', async (t) => {
  const { state, session } = fixture(t);
  for (const preferences of LEGACY_PREFERENCES) {
    state.requests.clear();
    const transactionsBefore = session.withTransaction.mock.callCount();
    const legacy = storedRequest(state, { preferences });
    const res = await submit({ preferences: [pref(3, 1)] });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body.request.originalAssignment, { groupNumber: 1, tutorialNumber: 1 });
    // The legacy record is kept for history, closed with the new reason and its original preferences.
    const old = state.requests.get(String(legacy._id));
    assert.deepEqual([old.status, old.closeReason, old.closedAt.getTime()], ['EXPIRED', 'TUTORIAL_SELECTION_REQUIRED', RECEIVED.getTime()]);
    assert.deepEqual(old.preferences, preferences);
    // Exactly one OPEN request remains: the new one, with exact pairs.
    const open = storedRows(state).filter((row) => row.status === 'OPEN');
    assert.deepEqual(open.map((row) => String(row._id)), [res.body.request._id]);
    assert.deepEqual(open[0].preferences, [pref(3, 1)]);
    assert.equal(state.requests.size, 2);
    assert.equal(session.withTransaction.mock.callCount() - transactionsBefore, 2); // the expiry pass, then the submission
  }
});

// ---------------------------------------------------------------- Routes and authorization

function routeClient(t) {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'swap-request-test-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const userId = String(oid(80));
  let user;
  t.mock.method(User, 'findById', () => query(() => user));
  const validToken = `Bearer ${jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET)}`;
  return (method, url, { role, isActive = true, authorization = validToken, body = {} } = {}) => {
    user = role ? { _id: userId, role, isActive, tokenVersion: 0 } : null;
    const req = { method, url, body, query: {}, headers: { 'x-received-at': '2000-01-01T00:00:00.000Z' }, get: () => authorization };
    return new Promise((resolve, reject) => {
      const res = response();
      res.json = function (payload) { this.body = payload; resolve({ res: this, req }); return this; };
      swapRequestRoutes.handle(req, res, (error) => (error ? reject(error) : resolve({ res: { statusCode: 404 }, req })));
    });
  };
}

test('only authenticated, active normal students reach the swap request handlers', async (t) => {
  const request = routeClient(t);
  for (const [method, url] of [['POST', '/'], ['PATCH', `/${oid(50)}`]]) {
    assert.equal((await request(method, url, { role: 'normal_student', authorization: '' })).res.statusCode, 401);
    assert.equal((await request(method, url, { role: 'normal_student', authorization: 'Bearer invalid' })).res.statusCode, 401);
    assert.equal((await request(method, url, { role: 'normal_student', isActive: false })).res.statusCode, 403);
    for (const role of ROLES.filter((entry) => entry !== 'normal_student')) {
      assert.equal((await request(method, url, { role })).res.statusCode, 403, `${method} ${role}`);
    }
    const allowed = await request(method, url, { role: 'normal_student' });
    assert.deepEqual([allowed.res.statusCode, allowed.res.body.code], [400, 'INVALID_REQUEST']);
  }
  const badId = await request('PATCH', '/not-an-id', { role: 'normal_student', body: { preferences: [pref(2, 1)] } });
  assert.deepEqual([badId.res.statusCode, badId.res.body.code], [400, 'INVALID_ID']);
});

test('the route captures a trusted server receipt time before authentication', async (t) => {
  const request = routeClient(t);
  const before = Date.now();
  const { res, req } = await request('POST', '/', { authorization: '' });
  const after = Date.now();
  assert.equal(res.statusCode, 401);
  assert.ok(req.swapReceivedAt instanceof Date);
  assert.ok(req.swapReceivedAt.getTime() >= before && req.swapReceivedAt.getTime() <= after);
});

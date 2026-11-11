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
import CourseOffering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';
import Major from '../models/majorModel.js';
import User, { ROLES } from '../models/userModel.js';
import { emptyDays } from '../config/generatedTimetable.js';
import { acceptsAssignment } from '../controllers/swapRequestService.js';
import { getVisibleSwapRequests } from '../controllers/swapRequestController.js';
import swapRequestRoutes from '../routes/swapRequestRoutes.js';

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
// The window is in the past, so only the receipt time decides.
const OPEN_AT = new Date('2020-01-01T00:00:00.000Z');
const CLOSE_AT = new Date('2020-01-15T00:00:00.000Z');
const RECEIVED = new Date('2020-01-10T12:00:00.000Z');

// Supports equality, $in, $ne, $elemMatch (every condition on the same array entry) and dotted
// paths into arrays (preferences.groupNumber).
const valueAt = (row, path) => path.split('.').reduce((value, key) =>
  (Array.isArray(value) ? value.map((entry) => entry?.[key]) : value?.[key]), row);
function matchValue(actual, expected) {
  if (expected && typeof expected === 'object' && '$elemMatch' in expected) {
    return Array.isArray(actual) && actual.some((entry) => entry && typeof entry === 'object' && matches(entry, expected.$elemMatch));
  }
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
    session() { return this; },
    lean() { return this; },
    then(onFulfilled, onRejected) { return Promise.resolve().then(() => resolve(this)).then(onFulfilled, onRejected); },
  };
}

function template(id, groupNumber, tutorialNumber = null, { offering = OFFERING_A, publicationStatus = 'published', semesterNumber = 1 } = {}) {
  const row = { _id: oid(id), academicTerm: TERM_ID, major: MAJOR._id, semesterNumber, groupNumber,
    ...(tutorialNumber ? { tutorialNumber } : {}), publicationStatus, __v: 0, ...emptyDays() };
  const meeting = (componentType) => ({ courseOffering: offering._id, componentType, room: ROOM._id,
    instructor: { name: 'Dr. Teacher', instructorType: componentType === 'LECTURE' ? 'Lecturer' : 'TA Tutorial' } });
  if (tutorialNumber) row.sunday[0].everyWeek = meeting('TUTORIAL');
  else row.saturday[0].everyWeek = meeting('LECTURE');
  return row;
}

function electiveSchedule(id, groupNumber, tutorialNumber, offerings) {
  return { _id: oid(id), academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber, tutorialNumber,
    publicationStatus: 'published', __v: 0,
    blocks: [{ blockNumber: 1, lecture: { day: 'monday', slot: 2 }, tutorial: { day: 'tuesday', slot: 3 },
      options: offerings.map((offering) => ({ courseOffering: offering._id,
        lecture: { room: ROOM._id, instructorId: null }, tutorial: { room: ROOM._id, instructorId: null } })) }] };
}
const choose = (offering) => ({ blockNumber: 1, courseOffering: offering._id });

// Viewer at G1/T1 (CSEN 101), with no swap request. Published pairs: G1/T1-T3, G2/T1-T2 and G3/T1
// share CSEN 101; G2/T3 has CSEN 102; G3/T2 is a draft.
function fixture(t) {
  const state = {
    terms: [{ _id: TERM_ID, name: 'Winter 2019', isActive: true, isArchived: false, scheduleSwapStart: OPEN_AT, scheduleSwapEnd: CLOSE_AT }],
    users: [{ _id: VIEWER, role: 'normal_student', isActive: true }],
    assignments: [{ _id: VIEWER_SCHEDULE, student: VIEWER, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 }],
    lectures: [template(10, 1), template(20, 2), template(30, 3)],
    tutorials: [template(11, 1, 1), template(12, 1, 2), template(13, 1, 3), template(21, 2, 1), template(22, 2, 2),
      template(23, 2, 3, { offering: OFFERING_B }), template(31, 3, 1), template(32, 3, 2, { publicationStatus: 'draft' })],
    electives: [],
    declarations: [],
    offerings: [OFFERING_A, OFFERING_B, OFFERING_E1, OFFERING_E2],
    requests: [],
    // Number of readAssignedSchedule reads that see the viewer moved to another semester.
    changeViewerAssignment: 0,
  };
  const findAll = (key) => (filter) => query(() => state[key].filter((row) => matches(row, filter)));
  const findFirst = (key) => (filter) => query(() => state[key].find((row) => matches(row, filter)) ?? null);
  t.mock.method(AcademicTerm, 'findOne', findFirst('terms'));
  t.mock.method(StudentSchedule, 'find', findAll('assignments'));
  // readAssignedSchedule is the only StudentSchedule read without select().
  t.mock.method(StudentSchedule, 'findOne', (filter) => query((current) => {
    const row = state.assignments.find((entry) => matches(entry, filter)) ?? null;
    if (row && current.selected === undefined && state.changeViewerAssignment > 0) {
      state.changeViewerAssignment -= 1;
      return { ...row, semesterNumber: 2 };
    }
    return row;
  }));
  t.mock.method(User, 'find', findAll('users'));
  t.mock.method(ElectiveDeclaration, 'find', findAll('declarations'));
  t.mock.method(ElectiveDeclaration, 'findOne', findFirst('declarations'));
  for (const [Model, key] of [[Lecture, 'lectures'], [Tutorial, 'tutorials'], [ElectiveSchedule, 'electives']]) {
    t.mock.method(Model, 'find', findAll(key));
    t.mock.method(Model, 'findOne', findFirst(key));
  }
  const swapFinds = t.mock.method(SwapRequest, 'find', findAll('requests'));
  t.mock.method(CourseOffering, 'find', findAll('offerings'));
  t.mock.method(Room, 'find', () => query(() => [ROOM]));
  t.mock.method(Major, 'find', () => query(() => [MAJOR]));

  // #36 is read-only: no writes and no transactions.
  const forbidden = [t.mock.method(mongoose, 'startSession', async () => { throw new Error('#36 must not open a transaction'); })];
  for (const Model of [SwapRequest, StudentSchedule, Lecture, Tutorial, ElectiveSchedule, ElectiveDeclaration, User]) {
    for (const method of ['create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'deleteOne', 'deleteMany', 'bulkWrite']) {
      forbidden.push(t.mock.method(Model, method, () => { throw new Error(`${Model.modelName}.${method} must not be called by #36`); }));
    }
    forbidden.push(t.mock.method(Model.prototype, 'save', async () => { throw new Error(`${Model.modelName}.save must not be called by #36`); }));
  }
  t.after(() => assert.ok(forbidden.every((method) => method.mock.callCount() === 0), 'Data was written during #36'));
  return { state, swapFinds };
}

let sequence = 0;
// A requester with an account, a live StudentSchedule and an OPEN request. Pass null for live or user to omit them.
function addRequester(state, groupNumber, tutorialNumber, preferences, { request = {}, live = {}, user = {}, selections = null, submittedAt } = {}) {
  sequence += 1;
  const student = oid(200 + sequence);
  const scheduleId = oid(300 + sequence);
  if (user !== null) state.users.push({ _id: student, role: 'normal_student', isActive: true, ...user });
  if (live !== null) state.assignments.push({ _id: scheduleId, student, academicTerm: TERM_ID, major: MAJOR._id,
    semesterNumber: 1, groupNumber, tutorialNumber, ...live });
  if (selections) state.declarations.push({ _id: oid(500 + sequence), student, academicTerm: TERM_ID, selections, revision: 0, __v: 0 });
  const row = { _id: oid(400 + sequence), student, academicTerm: TERM_ID, major: MAJOR._id, semesterNumber: 1,
    originalAssignment: { studentSchedule: scheduleId, groupNumber, tutorialNumber }, courseCodes: ['CSEN 101'],
    preferences, status: 'OPEN', submittedAt: submittedAt ?? new Date(OPEN_AT.getTime() + sequence * 1000),
    lastEditedAt: null, closedAt: null, closeReason: null, createdAt: OPEN_AT, updatedAt: OPEN_AT, __v: 0, ...request };
  state.requests.push(row);
  return row;
}

async function list({ receivedAt = RECEIVED, student = VIEWER } = {}) {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
  await getVisibleSwapRequests({ user: { _id: student }, swapReceivedAt: receivedAt }, res, (error) => { res.forwarded = error; });
  return res;
}
const ids = (res) => res.body.requests.map((row) => row.requestId);
const meetingsOf = (request) => request.requesterSchedule.flatMap((entry) => entry.slots.flatMap((slot) => slot.meetings));

// No student/user/StudentSchedule/declaration IDs, identity fields, request internals or timestamps anywhere.
const FORBIDDEN_KEYS = new Set(['student', 'studentId', 'user', 'userId', 'email', 'fullName', 'originalAssignment', 'studentSchedule',
  'preferences', 'courseCodes', 'status', 'submittedAt', 'lastEditedAt', 'createdAt', 'updatedAt', 'closedAt', 'closeReason', '__v']);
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

// ---------------------------------------------------------------- Matching

test('acceptsAssignment matches only the exact lecture and tutorial pair', () => {
  const at = { groupNumber: 1, tutorialNumber: 2 };
  assert.equal(acceptsAssignment([pref(1)], at), false); // legacy lecture-only
  assert.equal(acceptsAssignment([{ groupNumber: 1 }], at), false);
  assert.equal(acceptsAssignment([pref(1, 2)], at), true);
  assert.equal(acceptsAssignment([pref(1, 3)], at), false);
  assert.equal(acceptsAssignment([pref(2, 2)], at), false); // same tutorial number, other lecture group
  assert.equal(acceptsAssignment([pref(2)], at), false);
  assert.equal(acceptsAssignment([pref(2), pref(1, 3), pref(1, 2)], at), true);
});

test('a viewer with no request of their own sees matching requests anonymously, oldest first', async (t) => {
  const { state } = fixture(t);
  const several = addRequester(state, 2, 1, [pref(1, 1), pref(3, 1)], { submittedAt: new Date('2020-01-05T00:00:00.000Z') });
  const specific = addRequester(state, 2, 2, [pref(1, 1)], { submittedAt: new Date('2020-01-03T00:00:00.000Z') });
  const sameGroup = addRequester(state, 1, 2, [pref(1, 1)], { submittedAt: new Date('2020-01-04T00:00:00.000Z') });
  addRequester(state, 3, 1, [pref(1, 2)]); // another tutorial of the viewer's group
  addRequester(state, 2, 1, [pref(3, 1)]); // the viewer's pair is not desired
  const res = await list();
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(ids(res), [specific, sameGroup, several].map((row) => String(row._id)));
  assert.deepEqual(Object.keys(res.body).sort(), ['currentAssignment', 'requests', 'slots', 'term']);
  assert.deepEqual(res.body.term, { _id: String(TERM_ID), name: 'Winter 2019' });
  assert.deepEqual(res.body.currentAssignment, { groupNumber: 1, tutorialNumber: 1 });
  assert.equal(res.body.slots.length, 5);
  const [first, , last] = res.body.requests;
  assert.deepEqual(Object.keys(first).sort(), ['desiredGroups', 'requestId', 'requesterGroup', 'requesterSchedule']);
  assert.deepEqual(first.requesterGroup, { groupNumber: 2, tutorialNumber: 2 });
  assert.deepEqual(first.desiredGroups, [pref(1, 1)]);
  assert.deepEqual(last.desiredGroups, [pref(1, 1), pref(3, 1)]);
  // The complete schedule is the requester's own lecture group and tutorial.
  assert.deepEqual(last.requesterSchedule.map((row) => row.courseCode), ['CSEN 101']);
  assert.deepEqual(meetingsOf(last).map((row) => [row.type, row.groupNumber, row.tutorialNumber]).sort(),
    [['LECTURE', 2, null], ['TUTORIAL', 2, 1]]);
  assertAnonymous(res.body, state);
});

test('own, other-term, other-cohort and closed requests are never shown', async (t) => {
  const { state } = fixture(t);
  addRequester(state, 1, 1, [pref(1, 1)], { request: { student: VIEWER } });
  addRequester(state, 2, 1, [pref(1, 1)], { request: { academicTerm: OTHER_TERM_ID } });
  addRequester(state, 2, 1, [pref(1, 1)], { request: { semesterNumber: 2 }, live: { semesterNumber: 2 } });
  for (const status of ['COMPLETED', 'WITHDRAWN', 'EXPIRED']) addRequester(state, 2, 1, [pref(1, 1)], { request: { status, closedAt: OPEN_AT } });
  assert.deepEqual((await list()).body.requests, []);
  const visible = addRequester(state, 2, 1, [pref(1, 1)]);
  assert.deepEqual(ids(await list()), [String(visible._id)]);
});

test('stale assignments and inactive, advising or missing requesters are hidden without closing requests', async (t) => {
  const { state } = fixture(t);
  const visible = addRequester(state, 2, 1, [pref(1, 1)]);
  addRequester(state, 2, 1, [pref(1, 1)], { live: { groupNumber: 3 } });
  addRequester(state, 2, 1, [pref(1, 1)], { live: { tutorialNumber: 2 } });
  addRequester(state, 2, 1, [pref(1, 1)], { live: { _id: oid(399) } });
  addRequester(state, 2, 1, [pref(1, 1)], { live: { semesterNumber: 2 } });
  addRequester(state, 2, 1, [pref(1, 1)], { live: null });
  addRequester(state, 2, 1, [pref(1, 1)], { user: { isActive: false } });
  addRequester(state, 2, 1, [pref(1, 1)], { user: { role: 'advising_student' } });
  addRequester(state, 2, 1, [pref(1, 1)], { user: null });
  const res = await list();
  assert.deepEqual(ids(res), [String(visible._id)]);
  assert.ok(state.requests.every((row) => row.status === 'OPEN'));
});

test('requesters with a different course set or an unprocessed schedule are hidden', async (t) => {
  const { state } = fixture(t);
  state.lectures.push(template(50, 5, null, { publicationStatus: 'draft' }));
  state.tutorials.push(template(51, 5, 1));
  const visible = addRequester(state, 3, 1, [pref(1, 1)]);
  addRequester(state, 2, 3, [pref(1, 1)]); // CSEN 102 instead of CSEN 101
  addRequester(state, 3, 2, [pref(1, 1)]); // draft tutorial template
  addRequester(state, 5, 1, [pref(1, 1)]); // draft lecture template
  addRequester(state, 4, 1, [pref(1, 1)]); // no templates
  assert.deepEqual(ids(await list()), [String(visible._id)]);
});

test('electives: each requester\'s declared alternatives belong to the compared complete schedule', async (t) => {
  const { state } = fixture(t);
  state.electives.push(electiveSchedule(60, 1, 1, [OFFERING_E1]), electiveSchedule(61, 2, 1, [OFFERING_E1, OFFERING_E2]));
  state.declarations.push({ _id: oid(62), student: VIEWER, academicTerm: TERM_ID, selections: [choose(OFFERING_E1)], revision: 0, __v: 0 });
  const visible = addRequester(state, 2, 1, [pref(1, 1)], { selections: [choose(OFFERING_E1)] });
  addRequester(state, 2, 1, [pref(1, 1)], { selections: [choose(OFFERING_E2)] }); // a different elective
  addRequester(state, 2, 1, [pref(1, 1)]); // no declaration, so the elective is missing
  addRequester(state, 2, 2, [pref(1, 1)], { selections: [choose(OFFERING_E1)] }); // G2/T2 has no elective schedule
  const res = await list();
  assert.deepEqual(ids(res), [String(visible._id)]);
  assert.deepEqual(res.body.requests[0].requesterSchedule.map((row) => row.courseCode), ['CSEN 101', 'ELCT 901']);
  assertAnonymous(res.body, state);
});

test('requests wanting the viewer\'s exact current pair are visible whatever the requesters\' current groups', async (t) => {
  const { state } = fixture(t);
  // Student A: the viewer moves to lecture 1, tutorial 2, still without a swap request of their own.
  state.assignments[0].tutorialNumber = 2;
  // Every requester below shares CSEN 101 and a processed schedule, so only the desired pair decides.
  state.lectures.push(template(46, 4));
  state.tutorials.push(template(47, 4, 2));
  state.tutorials = state.tutorials.map((row) => (row.groupNumber === 2 && row.tutorialNumber === 3 ? template(23, 2, 3) : row));
  const at = (day) => ({ submittedAt: new Date(`2020-01-0${day}T00:00:00.000Z`) });
  const b = addRequester(state, 3, 1, [pref(1, 2)], at(2));
  const c = addRequester(state, 4, 2, [pref(1, 2)], at(3));
  const d = addRequester(state, 2, 3, [pref(1, 2)], at(4));
  addRequester(state, 3, 1, [pref(1, 3)], at(5)); // E: another tutorial of the viewer's lecture group
  const g = addRequester(state, 2, 1, [pref(3, 1), pref(1, 2)], at(6)); // several pairs, one exact match
  const expected = [b, c, d, g].map((row) => String(row._id));

  const res = await list();
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.currentAssignment, { groupNumber: 1, tutorialNumber: 2 });
  assert.deepEqual(ids(res), expected);
  // Each result shows the requester's current pair and their desired pairs, and nothing identifying.
  assert.deepEqual(res.body.requests.map((row) => [row.requesterGroup, row.desiredGroups]), [
    [{ groupNumber: 3, tutorialNumber: 1 }, [pref(1, 2)]],
    [{ groupNumber: 4, tutorialNumber: 2 }, [pref(1, 2)]],
    [{ groupNumber: 2, tutorialNumber: 3 }, [pref(1, 2)]],
    [{ groupNumber: 2, tutorialNumber: 1 }, [pref(1, 2), pref(3, 1)]],
  ]);
  assertAnonymous(res.body, state);

  // The viewer's own OPEN request, wanting a pair none of them holds, changes nothing: no reciprocal matching.
  addRequester(state, 1, 2, [pref(4, 1)], { request: { student: VIEWER }, live: null, user: null });
  assert.deepEqual(ids(await list()), expected);
});

test('legacy lecture-only and mixed requests are hidden before expiry, and #36 never closes them', async (t) => {
  const { state } = fixture(t);
  const visible = addRequester(state, 2, 1, [pref(1, 1)]);
  const lectureOnly = addRequester(state, 2, 2, [pref(1)]);
  const mixed = addRequester(state, 3, 1, [pref(1, 1), pref(3)]); // includes the viewer's exact pair
  const res = await list();
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(ids(res), [String(visible._id)]);
  assertAnonymous(res.body, state);
  // Read-only: both stay OPEN with their preferences (the fixture's write guard also fails on any write).
  assert.deepEqual([lectureOnly.status, mixed.status], ['OPEN', 'OPEN']);
  assert.deepEqual(mixed.preferences, [pref(1, 1), pref(3)]);
});

test('the candidate query asks the database for the viewer\'s exact current pair', async (t) => {
  const { state, swapFinds } = fixture(t);
  addRequester(state, 2, 1, [pref(1, 1)]);
  assert.equal((await list()).statusCode, 200);
  const [filter] = swapFinds.mock.calls.at(-1).arguments;
  assert.deepEqual(filter.preferences, { $elemMatch: { groupNumber: 1, tutorialNumber: 1 } });
  assert.equal('preferences.groupNumber' in filter, false);
  assert.equal(filter.status, 'OPEN');
  assert.ok(same(filter.academicTerm, TERM_ID) && same(filter.major, MAJOR._id));
  assert.equal(filter.semesterNumber, 1);
  assert.ok(same(filter.student.$ne, VIEWER));
  // The fake evaluates both conditions on one entry, as MongoDB does.
  assert.equal(matches({ preferences: [pref(1, 2), pref(2, 1)] }, { preferences: filter.preferences }), false);
  assert.equal(matches({ preferences: [pref(2, 1), pref(1, 1)] }, { preferences: filter.preferences }), true);
  assert.equal(matches({ preferences: [pref(1)] }, { preferences: filter.preferences }), false);
});

// ---------------------------------------------------------------- Errors and window

test('window, term, assignment and processing errors match #35', async (t) => {
  const { state } = fixture(t);
  addRequester(state, 2, 1, [pref(1, 1)]);
  for (const [receivedAt, status, code] of [
    [new Date(OPEN_AT.getTime() - 1), 403, 'SWAP_WINDOW_NOT_OPEN'],
    [OPEN_AT, 200, undefined],
    [new Date(CLOSE_AT.getTime() - 1), 200, undefined],
    [CLOSE_AT, 403, 'SWAP_WINDOW_CLOSED'],
  ]) {
    const res = await list({ receivedAt });
    assert.deepEqual([res.statusCode, res.body.code], [status, code], receivedAt.toISOString());
  }
  state.terms[0].isActive = false;
  let res = await list();
  assert.deepEqual([res.statusCode, res.body.code], [404, 'NO_ACTIVE_TERM']);
  state.terms[0].isActive = true;

  const assignments = state.assignments;
  state.assignments = assignments.filter((row) => !same(row.student, VIEWER));
  res = await list();
  assert.deepEqual([res.statusCode, res.body.code], [404, 'NO_ASSIGNED_SCHEDULE']);
  state.assignments = assignments;

  state.tutorials[0].publicationStatus = 'draft';
  res = await list();
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SCHEDULE_NOT_PROCESSED']);
  state.tutorials[0].publicationStatus = 'published';

  res = await list({ receivedAt: null });
  assert.ok(res.forwarded instanceof Error);
  assert.equal(res.body, undefined);
});

test('an assignment change while loading is retried, then reported as SCHEDULE_CHANGED', async (t) => {
  const { state } = fixture(t);
  // Semester-2 templates let readAssignedSchedule succeed, so the cohort comparison detects the change.
  state.lectures.push(template(80, 1, null, { semesterNumber: 2 }));
  state.tutorials.push(template(81, 1, 1, { semesterNumber: 2 }));
  const visible = addRequester(state, 2, 1, [pref(1, 1)]);
  state.changeViewerAssignment = 1;
  let res = await list();
  assert.deepEqual([res.statusCode, ids(res)], [200, [String(visible._id)]]);
  state.changeViewerAssignment = 3;
  res = await list();
  assert.deepEqual([res.statusCode, res.body.code], [409, 'SCHEDULE_CHANGED']);
});

// ---------------------------------------------------------------- Route

function routeClient(t) {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'swap-visibility-test-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  const userId = String(oid(80));
  let user;
  t.mock.method(User, 'findById', () => query(() => user));
  const validToken = `Bearer ${jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET)}`;
  return (method, url, { role, isActive = true, authorization = validToken } = {}) => {
    user = role ? { _id: userId, role, isActive, tokenVersion: 0 } : null;
    const req = { method, url, body: {}, query: {}, headers: { 'x-received-at': '2020-01-10T12:00:00.000Z' }, get: () => authorization };
    return new Promise((resolve, reject) => {
      const res = { statusCode: 200, status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; resolve({ res: this, req }); return this; } };
      swapRequestRoutes.handle(req, res, (error) => (error ? reject(error) : resolve({ res: { statusCode: 404 }, req })));
    });
  };
}

test('only authenticated, active normal students reach GET /eligible, which uses the server receipt time', async (t) => {
  fixture(t);
  const request = routeClient(t);
  assert.equal((await request('GET', '/eligible', { role: 'normal_student', authorization: '' })).res.statusCode, 401);
  assert.equal((await request('GET', '/eligible', { role: 'normal_student', authorization: 'Bearer invalid' })).res.statusCode, 401);
  assert.equal((await request('GET', '/eligible', { role: 'normal_student', isActive: false })).res.statusCode, 403);
  for (const role of ROLES.filter((entry) => entry !== 'normal_student')) {
    assert.equal((await request('GET', '/eligible', { role })).res.statusCode, 403, role);
  }
  // The client header claims a time inside the window; the real clock is after the 2020 window.
  const allowed = await request('GET', '/eligible', { role: 'normal_student' });
  assert.deepEqual([allowed.res.statusCode, allowed.res.body.code], [403, 'SWAP_WINDOW_CLOSED']);
  assert.ok(allowed.req.swapReceivedAt instanceof Date);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import router from '../routes/slotChangeRequestRoutes.js';
import {
  compareSlots, getSlotChangeRequestForStaff, listSlotChangeRequests, requestFilter, viewerStudentIds,
} from '../controllers/slotChangeQueueController.js';

// Run with: node --import ./test/noDatabase.js --test test/req43_47.test.js
// #43-46 staff list, search, filter and detail; #47 compare the current slot with the alternatives.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const ADVISOR = { _id: oid(2), role: 'advisor', fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg' };
const OTHER_ADVISOR = { _id: oid(3), role: 'advisor', fullName: 'Samer Amin', email: 'samer.amin@guc.edu.eg' };
const COORDINATOR = { _id: oid(4), role: 'coordinator', fullName: 'Marwa Ezzat' };
const STUDENT = { _id: oid(1), fullName: 'Shahd Reda', email: 'shahd.reda@student.guc.edu.eg', studentId: '49-5939', assignedAdvisor: ADVISOR._id };
const TERM = { _id: oid(5), name: 'Winter 2026' };
const COURSE = oid(6);
const OFFERING = oid(7);
const DRAFT_ID = oid(9);

const stored = (overrides = {}) => ({
  _id: oid(50), student: STUDENT, academicTerm: TERM, advisingSchedule: DRAFT_ID, course: COURSE,
  courseCode: 'CSEN 501', courseName: 'Data Base I', componentType: 'TUTORIAL',
  currentSlots: [{ slotId: 'T:1', offeringId: OFFERING, componentType: 'TUTORIAL', day: 'monday', slot: 2, weekPattern: 'EVERY_WEEK' }],
  note: 'Thursday would be better.', status: 'PENDING', submittedAt: new Date('2026-11-10T10:00:00Z'),
  withdrawnAt: null, response: null, advisor: ADVISOR._id,
  ...overrides,
});

// A query that records its chained calls and can be awaited.
function query(value, calls = []) {
  const chain = { calls, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'sort', 'populate', 'skip', 'limit']) {
    chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  }
  return chain;
}

function response() {
  return { statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; } };
}

async function call(handler, req) {
  const res = response();
  let nextError;
  await handler({ params: {}, query: {}, ...req }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

// ---- #43 scope

test('#43 - an Advisor is scoped to the students currently assigned to them; a Coordinator sees all', async (t) => {
  const distinct = t.mock.method(User, 'distinct', async () => [STUDENT._id]);
  assert.deepEqual(await viewerStudentIds(ADVISOR), [STUDENT._id]);
  assert.deepEqual(distinct.mock.calls[0].arguments, ['_id', { assignedAdvisor: ADVISOR._id }]);
  assert.equal(await viewerStudentIds(COORDINATOR), null);
  assert.equal(distinct.mock.calls.length, 1);
});

// ---- #44 search, #45 filters

test('#44 - search matches student ID or name and course code, as literal text', async (t) => {
  const distinct = t.mock.method(User, 'distinct', async () => [STUDENT._id]);
  const filter = await requestFilter(null, { search: 'CSEN 5.1' });
  const [studentQuery] = distinct.mock.calls.map((entry) => entry.arguments[1]);
  assert.equal(studentQuery.$or[0].studentId.source, 'CSEN 5\\.1');
  assert.equal(studentQuery.$or[1].fullName.flags, 'i');
  assert.deepEqual(filter.$and[0].$or[0], { student: { $in: [STUDENT._id] } });
  assert.equal(filter.$and[0].$or[1].courseCode.source, 'CSEN 5\\.1');
  assert.ok(filter.$and[0].$or[1].courseCode.test('csen 5.1'));
  assert.ok(!filter.$and[0].$or[1].courseCode.test('CSEN 501'));
});

test('#45 - status, Advisor, course and submission dates combine with the viewer scope', async (t) => {
  t.mock.method(User, 'distinct', async (field, query) => (query.assignedAdvisor ? [oid(11)] : []));
  const filter = await requestFilter([STUDENT._id], {
    status: 'PENDING', advisorId: String(OTHER_ADVISOR._id), courseId: String(COURSE), fromDate: '2026-11-01', toDate: '2026-11-12',
  });
  assert.equal(filter.status, 'PENDING');
  assert.ok(filter.course.equals(COURSE));
  assert.deepEqual(filter.$and[0], { student: { $in: [STUDENT._id] } });
  assert.deepEqual(filter.$and[1], { student: { $in: [oid(11)] } });
  const [from, to] = filter.$expr.$and;
  assert.equal(from.$gte[1], '2026-11-01');
  assert.equal(to.$lte[1], '2026-11-12');
  assert.equal(from.$gte[0].$dateToString.timezone, 'Africa/Cairo');
});

function setupList(t, { rows = [stored()], total = 1, scopedRows = rows, scope = [STUDENT._id] } = {}) {
  t.mock.method(User, 'distinct', async () => scope);
  const finds = [];
  t.mock.method(SlotChangeRequest, 'find', (filter) => {
    const calls = [];
    finds.push({ filter, calls });
    // The second find is the scope-wide course list for filterOptions.
    return query(finds.length === 1 ? rows : scopedRows, calls);
  });
  const counts = t.mock.method(SlotChangeRequest, 'countDocuments', async () => total);
  t.mock.method(User, 'find', () => query([ADVISOR]));
  return { finds, counts };
}

test('#43 - the list is newest first, paginated, with the current Advisor and the course filter options', async (t) => {
  const { finds } = setupList(t, {
    rows: [stored({ student: { ...STUDENT, assignedAdvisor: ADVISOR._id } })],
    scopedRows: [stored(), stored({ _id: oid(51) }), stored({ _id: oid(52), course: oid(8), courseCode: 'CSEN 401', courseName: 'Computer Programming Lab' })],
  });
  const res = await call(listSlotChangeRequests, { user: ADVISOR, query: { page: '2', limit: '10' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(finds[0].filter, { $and: [{ student: { $in: [STUDENT._id] } }] });
  assert.deepEqual(finds[0].calls.find(([m]) => m === 'sort'), ['sort', { submittedAt: -1, _id: -1 }]);
  assert.deepEqual(finds[0].calls.find(([m]) => m === 'skip'), ['skip', 10]);
  assert.deepEqual(finds[1].filter, { student: { $in: [STUDENT._id] } });
  const [row] = res.body.requests;
  assert.equal(row.status, 'PENDING');
  assert.deepEqual(row.student, { id: STUDENT._id, fullName: 'Shahd Reda', studentId: '49-5939', email: STUDENT.email });
  assert.deepEqual(row.advisor, { id: ADVISOR._id, fullName: ADVISOR.fullName, email: ADVISOR.email });
  assert.deepEqual(row.course, { id: COURSE, code: 'CSEN 501', name: 'Data Base I' });
  assert.equal(row.componentType, 'TUTORIAL');
  assert.deepEqual(row.academicTerm, { id: TERM._id, name: 'Winter 2026' });
  assert.equal(res.body.page, 2);
  assert.equal(res.body.limit, 10);
  assert.equal(res.body.total, 1);
  assert.deepEqual(res.body.filterOptions.courses.map((course) => course.code), ['CSEN 401', 'CSEN 501']);
});

test('#43 - a Coordinator lists every request without a student scope', async (t) => {
  const { finds } = setupList(t);
  const res = await call(listSlotChangeRequests, { user: COORDINATOR, query: {} });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(finds[0].filter, {});
  assert.deepEqual(finds[1].filter, {});
});

test('#44-45 - invalid queries are refused before any database work', async (t) => {
  const { finds } = setupList(t);
  for (const query of [{ status: 'DONE' }, { courseId: 'nope' }, { fromDate: '2026-02-30' }, { sort: 'name' }, { fromDate: '2026-11-12', toDate: '2026-11-01' }]) {
    const res = await call(listSlotChangeRequests, { user: COORDINATOR, query });
    assert.equal(res.statusCode, 400, JSON.stringify(query));
    assert.equal(res.body.code, 'INVALID_QUERY');
  }
  assert.equal(finds.length, 0);
});

// ---- #46 detail

function setupDetail(t, request) {
  t.mock.method(SlotChangeRequest, 'findById', () => query(request));
  t.mock.method(User, 'findById', () => query(ADVISOR));
  t.mock.method(DraftSchedule, 'findById', () => query(null));
}

test('#46 - the assigned Advisor and a Coordinator open a request; it carries the draft and term', async (t) => {
  setupDetail(t, stored());
  for (const user of [ADVISOR, COORDINATOR]) {
    const res = await call(getSlotChangeRequestForStaff, { user, params: { id: String(oid(50)) } });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.request.status, 'PENDING');
    assert.equal(res.body.request.student.studentId, '49-5939');
    assert.equal(res.body.request.advisor.fullName, ADVISOR.fullName);
    assert.equal(res.body.request.note, 'Thursday would be better.');
    assert.ok(res.body.request.draftId.equals(DRAFT_ID));
    assert.deepEqual(res.body.request.academicTerm, { id: TERM._id, name: 'Winter 2026' });
    // The draft was deleted: no comparison, but the request still opens.
    assert.equal(res.body.comparison, null);
  }
});

test('#46 - another Advisor, a missing request and a bad id are refused', async (t) => {
  setupDetail(t, stored());
  const other = await call(getSlotChangeRequestForStaff, { user: OTHER_ADVISOR, params: { id: String(oid(50)) } });
  assert.equal(other.statusCode, 404);
  assert.equal(other.body.code, 'NOT_FOUND');
  const bad = await call(getSlotChangeRequestForStaff, { user: COORDINATOR, params: { id: 'abc' } });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.body.code, 'INVALID_ID');
  t.mock.method(SlotChangeRequest, 'findById', () => query(null));
  const missing = await call(getSlotChangeRequestForStaff, { user: COORDINATOR, params: { id: String(oid(99)) } });
  assert.equal(missing.statusCode, 404);
});

// ---- #47 compare

const meeting = (slotId, overrides = {}) => ({
  slotId, sourceTemplateId: oid(70), sourceKind: 'TUTORIAL', source: oid(70), courseOffering: OFFERING,
  componentType: 'TUTORIAL', day: 'monday', slot: 2, weekPattern: 'EVERY_WEEK', room: oid(80), roomLocation: 'C7.201',
  instructor: null, groupNumber: 1, tutorialNumber: 1, publicationStatus: 'published', capacity: 10, ...overrides,
});
const OTHER_OFFERING = oid(17);

function seatState(drafts) {
  return {
    offerings: [
      { _id: OFFERING, publicationStatus: 'published', course: { _id: COURSE, code: 'CSEN 501', name: 'Data Base I' } },
      { _id: OTHER_OFFERING, publicationStatus: 'published', course: { _id: oid(16), code: 'CSEN 503', name: 'Networks' } },
    ],
    meetings: [
      meeting('T:1'), // the student's current tutorial
      meeting('L:1', { componentType: 'LECTURE', sourceKind: 'LECTURE', day: 'sunday', slot: 1, tutorialNumber: null }), // same course, lecture
      meeting('N:1', { courseOffering: OTHER_OFFERING, componentType: 'LECTURE', day: 'tuesday', slot: 3 }), // another course
      meeting('T:2', { day: 'sunday', slot: 1, tutorialNumber: 2 }), // clashes with the course's own lecture
      meeting('T:3', { day: 'tuesday', slot: 3, weekPattern: 'ODD_WEEKS', tutorialNumber: 3, capacity: 2 }), // clashes with N:1 (every week)
      meeting('T:4', { day: 'wednesday', slot: 4, tutorialNumber: 4, capacity: 2 }), // free, one seat taken
      meeting('T:5', { day: 'thursday', slot: 5, tutorialNumber: 5, publicationStatus: 'draft' }), // unpublished
      meeting('B:1', { componentType: 'LAB', day: 'thursday', slot: 1 }), // same course, other component
    ],
    assignments: [], declarations: [],
    drafts,
  };
}

test('#47 - alternatives are the other published meetings of the same offering and component, with seats and clashes', () => {
  const draft = { _id: DRAFT_ID, status: 'READY_FOR_STUDENT_REVIEW', selectedMeetings: [{ slotId: 'T:1' }, { slotId: 'L:1' }, { slotId: 'N:1' }] };
  const someoneElse = { student: oid(30), selectedMeetings: [{ slotId: 'T:4' }] };
  const result = compareSlots(stored(), draft, seatState([{ ...draft, student: STUDENT._id }, someoneElse]));

  assert.equal(result.draftStatus, 'READY_FOR_STUDENT_REVIEW');
  assert.equal(result.offeringId, String(OFFERING));
  assert.deepEqual(result.current.map((row) => row.slotId), ['T:1']);
  assert.equal(result.current[0].courseCode, 'CSEN 501');
  assert.deepEqual(result.schedule.map((row) => row.slotId), ['L:1', 'T:1', 'N:1']);
  assert.deepEqual(result.alternatives.map((row) => row.slotId), ['T:2', 'T:3', 'T:4']);

  const [t2, t3, t4] = result.alternatives;
  assert.deepEqual(t2.clashes.map((clash) => [clash.slotId, clash.courseCode, clash.componentType]), [['L:1', 'CSEN 501', 'LECTURE']]);
  assert.deepEqual(t3.clashes.map((clash) => clash.slotId), ['N:1']);
  assert.equal(t3.clashes[0].courseName, 'Networks');
  assert.deepEqual(t4.clashes, []);
  assert.equal(t4.capacity, 2);
  assert.equal(t4.remainingCapacity, 1);
  assert.equal(t2.remainingCapacity, 10);
  assert.equal(t2.tutorialNumber, 2);
});

test('#47 - alternate-week meetings on opposite weeks do not clash', () => {
  const draft = { status: 'READY_FOR_STUDENT_REVIEW', selectedMeetings: [{ slotId: 'T:1' }, { slotId: 'N:1' }] };
  const state = seatState([]);
  state.meetings.find((row) => row.slotId === 'N:1').weekPattern = 'EVEN_WEEKS';
  const t3 = compareSlots(stored(), draft, state).alternatives.find((row) => row.slotId === 'T:3');
  assert.deepEqual(t3.clashes, []);
});

test('#47 - no draft means no comparison; an unpublished offering has no alternatives', () => {
  assert.equal(compareSlots(stored(), null, seatState([])), null);
  const state = seatState([]);
  state.offerings[0].publicationStatus = 'draft';
  const result = compareSlots(stored(), { selectedMeetings: [{ slotId: 'T:1' }] }, state);
  assert.equal(result.offeringPublished, false);
  assert.deepEqual(result.alternatives, []);
  assert.equal(result.draftStatus, 'DRAFT');
});

test('#47 - a legacy request without a meeting snapshot finds its offering by course', () => {
  const request = stored({ currentSlots: undefined, currentGroup: { groupId: oid(40), groupNumber: 1, meetings: [] } });
  const result = compareSlots(request, { selectedMeetings: [{ slotId: 'T:1' }] }, seatState([]));
  assert.equal(result.offeringId, String(OFFERING));
  assert.deepEqual(result.current.map((row) => row.slotId), ['T:1']);
});

// ---- routes

test('only authenticated Advisors and Coordinators reach the staff list and detail', () => {
  const layer = (path) => router.stack.find((entry) => entry.route?.path === path && entry.route.methods.get);
  for (const path of ['/', '/:id']) {
    const handlers = layer(path).route.stack.map((entry) => entry.handle.name);
    assert.equal(handlers[0], 'requireAuth', path);
    assert.equal(handlers.length, 3, path);
  }
  const order = router.stack.filter((entry) => entry.route?.methods.get).map((entry) => entry.route.path);
  assert.ok(order.indexOf('/me') < order.indexOf('/:id'), '/me must be registered before /:id');
});

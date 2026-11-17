import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import Notification from '../models/notificationModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import { advisingScheduleReader } from '../config/slotChangeSchedule.js';
import { createSlotChangeRequest, getMySlotChangeOptions } from '../controllers/slotChangeRequestController.js';

// Run with: node --import ./test/noDatabase.js --test test/req40.test.js
// #40 - an advising student requests a change to one assigned slot of a review-ready schedule.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = oid(1);
const ADVISOR = oid(2);
const TERM = oid(3);
const SCHEDULE = oid(4);
const CSEN501 = oid(5);
const MATH301 = oid(6);
const TUT_12 = oid(7);
const LEC_3 = oid(8);

const group = (groupId, groupNumber, day, componentType = 'LECTURE') => ({ slots: [{
  slotId: `slot:${groupId}:${componentType}`, sourceTemplateId: groupId,
  sourceKind: componentType === 'LECTURE' ? 'LECTURE' : 'TUTORIAL', offeringId: oid(100), componentType,
  groupNumber, day, slot: 2, room: 'C7.201', weekPattern: 'EVERY_WEEK',
}] });
const reviewSchedule = (overrides = {}) => ({
  id: SCHEDULE,
  status: 'READY_FOR_STUDENT_REVIEW',
  courses: [
    { courseId: CSEN501, code: 'CSEN 501', name: 'Data Base I', components: { LECTURE: group(LEC_3, 3, 'Sunday'), TUTORIAL: group(TUT_12, 12, 'Saturday', 'TUTORIAL'), LAB: null } },
    { courseId: MATH301, code: 'MATH 301', name: 'Mathematics III', components: { LECTURE: group(oid(9), 1, 'Monday') } },
  ],
  ...overrides,
});
const DAY = 24 * 60 * 60 * 1000;
const activeTerm = (overrides = {}) => ({ _id: TERM, name: 'Winter 2026', advisingEnd: new Date(Date.now() + 7 * DAY), ...overrides });

// A query that can be chained with select/session/lean and awaited.
const query = (value) => {
  const chain = { select: () => chain, session: () => chain, lean: () => chain,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  return chain;
};

function setup(t, { term = activeTerm(), schedule = reviewSchedule(), student = {}, pending = false, createError = null, notifyFails = false } = {}) {
  const studentDoc = { _id: STUDENT, fullName: 'Shahd Reda', email: 'shahd.reda@student.guc.edu.eg', studentId: '49-5939',
    role: 'advising_student', isActive: true, assignedAdvisor: ADVISOR, ...student };
  const advisorDoc = { _id: ADVISOR, fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg' };
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }));
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(User, 'findById', (id) => query(String(id) === String(STUDENT) ? studentDoc : String(id) === String(ADVISOR) ? advisorDoc : null));
  t.mock.method(User, 'findOne', (filter) => query(String(filter._id) === String(ADVISOR) ? advisorDoc : null));
  t.mock.method(User, 'findOneAndUpdate', () => query(studentDoc));
  t.mock.method(AcademicTerm, 'findOne', () => query(term));
  t.mock.method(advisingScheduleReader, 'read', async () => schedule);
  t.mock.method(SlotChangeRequest, 'exists', () => query(pending ? { _id: oid(99) } : null));
  const created = [];
  t.mock.method(SlotChangeRequest, 'create', async ([doc]) => {
    if (createError) throw createError;
    const request = new SlotChangeRequest({ _id: oid(50), ...doc });
    await request.validate();
    created.push(request);
    return [request];
  });
  const userUpdates = [];
  t.mock.method(User.collection, 'updateOne', async (filter, update) => { userUpdates.push({ filter, update }); return { matchedCount: 1 }; });
  const notifications = [];
  t.mock.method(Notification, 'create', async (doc) => {
    if (notifyFails) throw new Error('write failed');
    notifications.push(doc);
    return doc;
  });
  t.mock.method(console, 'error', () => {});
  return { created, userUpdates, notifications };
}

function response() {
  return { statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; } };
}

async function submit(body) {
  const res = response();
  let nextError;
  await createSlotChangeRequest({ user: { _id: STUDENT }, body }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

async function options() {
  const res = response();
  let nextError;
  await getMySlotChangeOptions({ user: { _id: STUDENT } }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

const VALID = { courseId: String(CSEN501), componentType: 'TUTORIAL', note: 'Thursday would be better.' };

test('a valid request is saved as Pending with a copy of the current slot', async (t) => {
  const { created } = setup(t);
  const res = await submit(VALID);
  assert.equal(res.statusCode, 201);
  assert.equal(created.length, 1);
  const saved = created[0];
  assert.equal(saved.status, 'PENDING');
  assert.equal(String(saved.advisor), String(ADVISOR));
  assert.equal(String(saved.advisingSchedule), String(SCHEDULE));
  assert.equal(saved.courseCode, 'CSEN 501');
  assert.equal(saved.componentType, 'TUTORIAL');
  assert.equal(saved.currentSlots.length, 1);
  assert.equal(saved.currentSlots[0].groupNumber, 12);
  assert.equal(String(saved.currentSlots[0].sourceTemplateId), String(TUT_12));
  assert.equal(saved.note, 'Thursday would be better.');
  const { request } = res.body;
  assert.equal(request.status, 'PENDING');
  assert.deepEqual(request.course, { id: CSEN501, code: 'CSEN 501', name: 'Data Base I' });
  assert.equal(request.student.studentId, '49-5939');
  assert.equal(request.advisor.fullName, 'Dallal Abdelaziz');
  assert.equal(request.response, null);
});

test('the note is optional and the component type is case-insensitive', async (t) => {
  const { created } = setup(t);
  const res = await submit({ courseId: String(CSEN501), componentType: 'lecture' });
  assert.equal(res.statusCode, 201);
  assert.equal(created[0].componentType, 'LECTURE');
  assert.equal(created[0].note, '');
});

test('the student gets SLOT_CHANGE as a pending request type, replacing NONE', async (t) => {
  const { userUpdates } = setup(t);
  await submit(VALID);
  assert.equal(userUpdates.length, 1);
  assert.deepEqual(userUpdates[0].filter, { _id: STUDENT, role: 'advising_student' });
  const union = userUpdates[0].update[0].$set.pendingRequestTypes.$setUnion;
  assert.deepEqual(union[1], ['SLOT_CHANGE']);
  assert.deepEqual(union[0].$filter.cond, { $ne: ['$$this', 'NONE'] });
});

test('#119 - the assigned advisor is notified with a link to the request', async (t) => {
  const { notifications } = setup(t);
  await submit(VALID);
  assert.deepEqual(notifications, [{
    recipient: ADVISOR,
    type: 'SLOT_CHANGE_SUBMITTED',
    title: 'New slot-change request',
    message: 'Shahd Reda (49-5939) requested a change to the CSEN 501 tutorial.',
    link: `/slot-change-requests/${oid(50)}`,
  }]);
});

test('#119 - a student without an assigned advisor notifies nobody', async (t) => {
  const { notifications } = setup(t, { student: { assignedAdvisor: null } });
  const res = await submit(VALID);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.request.advisor, null);
  assert.equal(notifications.length, 0);
});

test('a failed notification does not undo the request', async (t) => {
  const { created } = setup(t, { notifyFails: true });
  const res = await submit(VALID);
  assert.equal(res.statusCode, 201);
  assert.equal(created.length, 1);
});

test('refusals save nothing and notify nobody', async (t) => {
  const cases = [
    ['no active term', { term: null }, VALID, 409, 'NO_ACTIVE_TERM'],
    ['advising deadline passed', { term: activeTerm({ advisingEnd: new Date(Date.now() - DAY) }) }, VALID, 409, 'ADVISING_DEADLINE_PASSED'],
    ['deadline passed is reported even when not in review', { term: activeTerm({ advisingEnd: new Date(Date.now() - DAY) }), schedule: null }, VALID, 409, 'ADVISING_DEADLINE_PASSED'],
    ['no schedule yet', { schedule: null }, VALID, 409, 'NOT_IN_REVIEW'],
    ['schedule still a draft', { schedule: reviewSchedule({ status: 'DRAFT' }) }, VALID, 409, 'NOT_IN_REVIEW'],
    ['schedule already processed', { schedule: reviewSchedule({ status: 'PROCESSED' }) }, VALID, 409, 'SCHEDULE_PROCESSED'],
    ['course not in the schedule', {}, { courseId: String(oid(77)), componentType: 'LECTURE' }, 400, 'NO_CURRENT_SLOT'],
    ['component with no assigned slot', {}, { courseId: String(CSEN501), componentType: 'LAB' }, 400, 'NO_CURRENT_SLOT'],
    ['component the course does not have', {}, { courseId: String(MATH301), componentType: 'TUTORIAL' }, 400, 'NO_CURRENT_SLOT'],
    ['already a pending request for the component', { pending: true }, VALID, 409, 'REQUEST_ALREADY_PENDING'],
    ['two submissions at once (database rule)', { createError: Object.assign(new Error('E11000 duplicate key'), { code: 11000 }) }, VALID, 409, 'REQUEST_ALREADY_PENDING'],
    ['invalid component type', {}, { courseId: String(CSEN501), componentType: 'SEMINAR' }, 400, 'INVALID_REQUEST'],
    ['invalid course id', {}, { courseId: 'abc', componentType: 'LAB' }, 400, 'INVALID_REQUEST'],
    ['note longer than 500 characters', {}, { ...VALID, note: 'x'.repeat(501) }, 400, 'INVALID_REQUEST'],
    ['the student tries to pick the new slot', {}, { ...VALID, groupId: String(oid(10)) }, 400, 'INVALID_REQUEST'],
  ];
  for (const [name, options, body, status, code] of cases) {
    await t.test(name, async (st) => {
      const { created, userUpdates, notifications } = setup(st, options);
      const res = await submit(body);
      assert.equal(res.statusCode, status);
      assert.equal(res.body.code, code);
      assert.equal(created.length, 0);
      assert.equal(userUpdates.length, 0);
      assert.equal(notifications.length, 0);
    });
  }
});

test('options list the review-ready schedule with each component and its current slot', async (t) => {
  setup(t);
  const res = await options();
  assert.equal(res.body.canRequest, true);
  assert.equal(res.body.lockedReason, null);
  assert.ok(res.body.advisingDeadline instanceof Date);
  const [csen, math] = res.body.courses;
  assert.deepEqual(csen.components.map((c) => c.type), ['LECTURE', 'TUTORIAL', 'LAB']);
  assert.equal(csen.components[1].slots[0].groupNumber, 12);
  assert.equal(csen.components[2].group, null);
  assert.deepEqual(math.components.map((c) => c.type), ['LECTURE']);
});

test('options hide the courses and give the reason when a request is not allowed', async (t) => {
  setup(t, { schedule: reviewSchedule({ status: 'DRAFT' }) });
  const res = await options();
  assert.equal(res.body.canRequest, false);
  assert.equal(res.body.lockedCode, 'NOT_IN_REVIEW');
  assert.match(res.body.lockedReason, /ready for your review/);
  assert.deepEqual(res.body.courses, []);
});

test('the real advising reader returns no schedule when no draft exists', async (t) => {
  setup(t);
  t.mock.restoreAll();
  t.mock.method(AcademicTerm, 'findOne', () => query(activeTerm()));
  t.mock.method(DraftSchedule, 'findOne', () => query(null));
  assert.equal(await advisingScheduleReader.read(STUDENT, TERM), null);
  const res = await options();
  assert.equal(res.body.lockedCode, 'NOT_IN_REVIEW');
});

test('the window closes at the exact deadline moment', async (t) => {
  const deadline = new Date('2026-11-15T21:59:59.000Z');
  setup(t, { term: activeTerm({ advisingEnd: deadline }) });
  t.mock.timers.enable({ apis: ['Date'], now: deadline.getTime() });
  const atDeadline = await submit(VALID);
  assert.equal(atDeadline.statusCode, 409);
  assert.equal(atDeadline.body.code, 'ADVISING_DEADLINE_PASSED');
  t.mock.timers.setTime(deadline.getTime() - 1);
  const justBefore = await submit(VALID);
  assert.equal(justBefore.statusCode, 201);
});

test('the model allows only one Pending request per student, term, course and component', () => {
  const index = SlotChangeRequest.schema.indexes().find(([, opts]) => opts.name === 'one_pending_slot_change_per_component');
  assert.deepEqual(index[0], { student: 1, academicTerm: 1, course: 1, componentType: 1 });
  assert.equal(index[1].unique, true);
  assert.deepEqual(index[1].partialFilterExpression, { status: 'PENDING' });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Notification from '../models/notificationModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Removal from '../models/mandatoryCourseRemovalRequestModel.js';
import { builderFixture } from './advisingBuilderFixture.js';
import { createMandatoryCourseRemovalRequest } from '../controllers/draftScheduleController.js';
import { notifyCoordinators } from '../config/notifications.js';

// Run with: node --import ./test/noDatabase.js --test test/req120.test.js
// #120 - every active coordinator is notified when a request needs their action.

const oid = () => new mongoose.Types.ObjectId();
const C1 = oid();
const C2 = oid();
const STUDENT = oid();
const REQUEST = oid();
const ADVISOR = { _id: oid(), fullName: 'Mona Adel' };

const query = (value) => ({ select() { return this; }, lean() { return this; },
  then(done, reject) { return Promise.resolve(value).then(done, reject); } });

function setup(t, { coordinators = [C1, C2], student = { fullName: 'Omar Ali', studentId: '61-1234' }, fail = false } = {}) {
  const state = { sent: [], coordinatorFilter: null };
  t.mock.method(User, 'find', (filter) => { state.coordinatorFilter = filter; return query(coordinators.map((_id) => ({ _id }))); });
  t.mock.method(User, 'findById', () => query(student));
  t.mock.method(Course, 'findById', () => query({ code: 'CSEN 401' }));
  t.mock.method(Notification, 'insertMany', async (docs) => {
    if (fail) throw new Error('write failed');
    state.sent.push(...docs);
    return docs;
  });
  t.mock.method(console, 'error', () => {});
  return state;
}

const one = (state) => ({ type: state.sent[0].type, title: state.sent[0].title, message: state.sent[0].message, link: state.sent[0].link });

// ---- The messages

test('graduation plan submitted: every coordinator is told, with a link to the plan', async (t) => {
  const state = setup(t);
  await notifyCoordinators('GRADUATION_PLAN_SUBMITTED', { requestId: REQUEST, studentId: STUDENT, advisor: ADVISOR });
  assert.deepEqual(state.sent.map((row) => row.recipient), [C1, C2]);
  assert.deepEqual(one(state), { type: 'GRADUATION_PLAN_SUBMITTED', title: 'Graduation plan submitted',
    message: 'Advisor Mona Adel submitted a graduation plan for Omar Ali (61-1234).', link: `/graduation-plans/${REQUEST}` });
});

test('exit-exam request: names the course and links to the graduation-plans review pages', async (t) => {
  const state = setup(t);
  await notifyCoordinators('EXIT_EXAM_REQUESTED', { requestId: REQUEST, studentId: STUDENT, advisor: ADVISOR, courseId: oid() });
  assert.deepEqual(one(state), { type: 'EXIT_EXAM_REQUESTED', title: 'Exit-exam request',
    message: 'Advisor Mona Adel requested an exit exam in CSEN 401 for Omar Ali (61-1234).', link: '/graduation-plans' });
});

test('mandatory-course removal request: names the course and links to the request', async (t) => {
  const state = setup(t);
  await notifyCoordinators('MANDATORY_REMOVAL_REQUESTED', { requestId: REQUEST, studentId: STUDENT, advisor: ADVISOR, courseId: oid() });
  assert.deepEqual(one(state), { type: 'MANDATORY_REMOVAL_REQUESTED', title: 'Mandatory-course removal request',
    message: "Advisor Mona Adel requested removing CSEN 401 from Omar Ali (61-1234)'s schedule.", link: `/mandatory-removal-requests/${REQUEST}` });
});

test('extra-hours request: states the hours and links to the request', async (t) => {
  const state = setup(t);
  await notifyCoordinators('EXTRA_HOURS_REQUESTED', { requestId: REQUEST, studentId: STUDENT, advisor: ADVISOR, hours: 4 });
  assert.deepEqual(one(state), { type: 'EXTRA_HOURS_REQUESTED', title: 'Extra-hours request',
    message: 'Advisor Mona Adel requested 4 extra credit hours for Omar Ali (61-1234).', link: `/extra-hours-requests/${REQUEST}` });
  state.sent.length = 0;
  await notifyCoordinators('EXTRA_HOURS_REQUESTED', { requestId: REQUEST, studentId: STUDENT, advisor: ADVISOR, hours: 1 });
  assert.match(state.sent[0].message, /requested 1 extra credit hour for/);
});

// ---- Who receives it, and failures

test('only active coordinators are looked up', async (t) => {
  const state = setup(t);
  await notifyCoordinators('GRADUATION_PLAN_SUBMITTED', { requestId: REQUEST, studentId: STUDENT, advisor: ADVISOR });
  assert.deepEqual(state.coordinatorFilter, { role: 'coordinator', isActive: { $ne: false } });
});

test('no active coordinator: nothing is written', async (t) => {
  const state = setup(t, { coordinators: [] });
  assert.deepEqual(await notifyCoordinators('EXTRA_HOURS_REQUESTED', { requestId: REQUEST, studentId: STUDENT, advisor: ADVISOR, hours: 2 }), []);
  assert.equal(Notification.insertMany.mock.callCount(), 0);
  assert.equal(state.sent.length, 0);
});

test('a missing student or advisor name still sends a readable message', async (t) => {
  const state = setup(t, { student: null });
  await notifyCoordinators('GRADUATION_PLAN_SUBMITTED', { requestId: REQUEST, studentId: STUDENT, advisor: null });
  assert.equal(state.sent[0].message, 'An advisor submitted a graduation plan for a student.');
});

test('a failed write is logged and never throws', async (t) => {
  setup(t, { fail: true });
  assert.deepEqual(await notifyCoordinators('EXIT_EXAM_REQUESTED', { requestId: REQUEST, studentId: STUDENT, advisor: ADVISOR }), []);
  assert.equal(console.error.mock.callCount(), 1);
});

// ---- Wired into a real handler (mandatory-course removal, #64)

const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
async function call(handler, req) { const res = response(); await handler({ params: {}, ...req }, res, (error) => { throw error; }); return res; }

function removalSetup(t, { fail = false } = {}) {
  const f = builderFixture(t);
  const { course } = f.addCourse({ semester: 4 });
  f.record(course, 'F');
  const sent = [];
  t.mock.method(Notification, 'insertMany', async (docs) => { if (fail) throw new Error('write failed'); sent.push(...docs); return docs; });
  t.mock.method(console, 'error', () => {});
  return { f, course, sent };
}

test('a saved removal request notifies the coordinator after the request is saved', async (t) => {
  const { f, course, sent } = removalSetup(t);
  const res = await call(createMandatoryCourseRemovalRequest, { params: { draftId: f.draft._id }, user: f.advisor,
    body: { courseId: course._id, reason: 'Deferral because the timetable cannot fit.' } });
  assert.equal(res.statusCode, 201);
  const saved = f.store.get(Removal)[0];
  assert.equal(sent.length, 1);
  assert.equal(String(sent[0].recipient), String(f.coordinator._id));
  assert.equal(sent[0].type, 'MANDATORY_REMOVAL_REQUESTED');
  assert.equal(sent[0].link, `/mandatory-removal-requests/${saved._id}`);
  assert.equal(sent[0].message, `Advisor Advisor requested removing ${course.code} from Advising Student (61-1234)'s schedule.`);
});

test('a rejected removal request notifies nobody', async (t) => {
  const { f, sent } = removalSetup(t);
  // A semester-8 course is not yet in a semester-6 student's mandatory backlog, so the request is refused.
  const { course: notBacklog } = f.addCourse({ semester: 8 });
  const refused = await call(createMandatoryCourseRemovalRequest, { params: { draftId: f.draft._id }, user: f.advisor,
    body: { courseId: notBacklog._id, reason: 'Not a backlog course' } });
  assert.equal(refused.statusCode, 409);
  assert.equal(f.store.get(Removal).length, 0);
  assert.equal(sent.length, 0);
});

test('a failed notification keeps the saved removal request', async (t) => {
  const { f, course } = removalSetup(t, { fail: true });
  const res = await call(createMandatoryCourseRemovalRequest, { params: { draftId: f.draft._id }, user: f.advisor,
    body: { courseId: course._id, reason: 'Deferral' } });
  assert.equal(res.statusCode, 201);
  assert.equal(f.store.get(Removal).length, 1);
});

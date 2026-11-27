import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import Notification from '../models/notificationModel.js';
import { login } from '../controllers/authController.js';
import { dueReminder } from '../controllers/advisingReminderService.js';

const oid = () => new mongoose.Types.ObjectId();
const DEADLINE = new Date('2027-01-01T00:00:00Z');
const TERM = { _id: oid(), advisingEnd: DEADLINE };
const ACCOUNT = {
  _id: oid(), role: 'advisor', fullName: 'Dallal Abdelaziz', email: 'advisor@guc.edu.eg',
  isActive: true, tokenVersion: 0, comparePassword: async (password) => password === 'test-password',
};
const OTHER_ADVISOR = { _id: oid(), fullName: 'Samer Amin', isActive: true };
const INACTIVE_ADVISOR = { _id: oid(), fullName: 'Inactive Advisor', isActive: false };
const TEST_SECRET = 'req121-test-secret';
const student = (number, advisor = ACCOUNT, overrides = {}) => ({
  _id: oid(), fullName: `Student ${number}`, studentId: `61-${String(number).padStart(4, '0')}`,
  role: 'advising_student', isActive: true, assignedAdvisor: advisor?._id ?? null, ...overrides,
});
const draft = (student, status, term = TERM) => ({ student: student._id, status, academicTerm: term._id });
const query = (value) => ({ select() { return this; }, lean() { return this; },
  then(done, reject) { return Promise.resolve(value).then(done, reject); } });

function setup(t, {
  now = '2026-12-29T00:00:00Z', term = TERM, user = ACCOUNT, students = [], drafts = [], enabled = true,
} = {}) {
  const state = { notifications: [], termReads: 0, userFilters: [], notifyFails: false };
  t.mock.timers.enable({ apis: ['Date'], now: new Date(now) });
  for (const [key, value] of Object.entries({
    JWT_SECRET: TEST_SECRET, JWT_EXPIRES_IN: '1d', ADVISING_REMINDERS_ENABLED: String(enabled),
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  t.mock.method(User, 'findOne', ({ email }) => query(user?.email === email ? user : null));
  t.mock.method(AcademicTerm, 'findOne', (filter) => {
    assert.deepEqual(filter, { isActive: true });
    state.termReads++;
    return query(term);
  });
  t.mock.method(User, 'find', (filter) => {
    state.userFilters.push(filter);
    assert.deepEqual(filter.isActive, { $ne: false });
    if (filter.role === 'advisor') {
      return query([ACCOUNT, OTHER_ADVISOR, INACTIVE_ADVISOR]
        .filter((advisor) => advisor.isActive && filter._id.$in.includes(String(advisor._id))));
    }
    assert.equal(filter.role, 'advising_student');
    return query(students.filter((student) => student.role === filter.role && student.isActive !== false
      && (!filter.assignedAdvisor || filter.assignedAdvisor.equals(student.assignedAdvisor))));
  });
  t.mock.method(DraftSchedule, 'find', (filter) => {
    assert.equal(filter.academicTerm, TERM._id);
    assert.equal(filter.status, 'PROCESSED');
    return query(drafts.filter((row) => row.academicTerm.equals(filter.academicTerm)
      && row.status === filter.status && filter.student.$in.some((id) => id.equals(row.student))));
  });
  t.mock.method(Notification, 'create', async (doc) => {
    if (state.notifyFails) throw new Error('notification write failed');
    state.notifications.push(doc);
    return doc;
  });
  state.log = t.mock.method(console, 'error', () => {});
  return state;
}

async function signIn({ email = ACCOUNT.email, password = 'test-password', onResponse } = {}) {
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; onResponse?.(); return this; } };
  await login({ body: { email, password } }, response);
  return response;
}

test('3-day and 1-day reminder windows include their boundaries and exclude the deadline itself', () => {
  assert.equal(dueReminder(DEADLINE, new Date('2026-12-28T23:59:59Z')), null);
  assert.equal(dueReminder(DEADLINE, new Date('2026-12-29T00:00:00Z')), 3);
  assert.equal(dueReminder(DEADLINE, new Date('2026-12-30T23:59:59Z')), 3);
  assert.equal(dueReminder(DEADLINE, new Date('2026-12-31T00:00:00Z')), 1);
  assert.equal(dueReminder(DEADLINE, new Date('2026-12-31T23:59:59Z')), 1);
  assert.equal(dueReminder(DEADLINE, DEADLINE), null);
  assert.equal(dueReminder(null, new Date('2026-12-31T00:00:00Z')), null);
});

test('each Advisor login saves one reminder for their own open schedules before returning the token', async (t) => {
  const noDraft = student(1);
  const editable = student(2);
  const ready = student(3);
  const processed = student(4);
  const students = [ready, noDraft, editable, processed, student(5, OTHER_ADVISOR), student(6, null),
    student(7, ACCOUNT, { isActive: false }), student(8, ACCOUNT, { role: 'normal_student' })];
  const state = setup(t, { students, drafts: [
    draft(noDraft, 'PROCESSED', { _id: oid() }),
    draft(editable, 'DRAFT'), draft(ready, 'READY_FOR_STUDENT_REVIEW'), draft(processed, 'PROCESSED'),
  ] });

  for (const count of [1, 2]) {
    const response = await signIn({ onResponse: () => assert.equal(state.notifications.length, count) });
    assert.equal(response.statusCode, 200);
    assert.equal(jwt.verify(response.body.token, TEST_SECRET).sub, String(ACCOUNT._id));
    assert.deepEqual(response.body.user, { id: ACCOUNT._id, fullName: ACCOUNT.fullName, email: ACCOUNT.email, role: 'advisor' });
  }

  assert.deepEqual(state.userFilters.map(({ assignedAdvisor }) => assignedAdvisor), [ACCOUNT._id, ACCOUNT._id]);
  assert.equal(state.termReads, 2);
  for (const notification of state.notifications) {
    assert.deepEqual(notification, {
      recipient: ACCOUNT._id, type: 'ADVISING_DEADLINE_REMINDER', title: 'Advising deadline in 3 days',
      message: "3 of your advising students' schedules are not processed yet: "
        + 'Student 1 (61-0001), Student 2 (61-0002), Student 3 (61-0003). The advising deadline is 1 Jan 2027, 02:00.',
      link: '/advising-students',
    });
  }
});

test('a Coordinator login saves just their summary grouped by active Advisor', async (t) => {
  const coordinator = { ...ACCOUNT, role: 'coordinator', _id: oid() };
  const state = setup(t, { user: coordinator, now: '2026-12-31T00:00:00Z',
    students: [student(1), student(2), student(3, OTHER_ADVISOR), student(4, null), student(5, INACTIVE_ADVISOR)],
  });
  assert.equal((await signIn()).statusCode, 200);
  assert.equal(state.userFilters[0].assignedAdvisor, undefined);
  assert.deepEqual(state.notifications, [{
    recipient: coordinator._id, type: 'ADVISING_DEADLINE_REMINDER', title: 'Advising deadline in 1 day',
    message: '5 advising schedules are not processed yet (Dallal Abdelaziz: 2, Samer Amin: 1, no active advisor: 2). '
      + 'The advising deadline is 1 Jan 2027, 02:00.',
    link: '/students',
  }]);
});

test('the Advisor list shows the first ten names and the remaining count', async (t) => {
  const state = setup(t, { students: Array.from({ length: 12 }, (_, index) => student(index)) });
  await signIn();
  assert.match(state.notifications[0].message, /Student 9 \(61-0009\) and 2 more\./);
  assert.doesNotMatch(state.notifications[0].message, /Student 10/);
});

test('an Advisor with no open assignments receives no reminder', async (t) => {
  const ownStudent = student(1);
  const state = setup(t, { students: [ownStudent, student(2, OTHER_ADVISOR)], drafts: [draft(ownStudent, 'PROCESSED')] });
  assert.equal((await signIn()).statusCode, 200);
  assert.deepEqual(state.notifications, []);
});

test('inactive, unsuccessful, and unrelated logins do not check reminders', async (t) => {
  for (const [context, user, options, expected] of [
    ['wrong password', ACCOUNT, { password: 'incorrect' }, 401],
    ['unknown account', null, {}, 401],
    ['inactive account', { ...ACCOUNT, isActive: false }, {}, 403],
    ['student', { ...ACCOUNT, role: 'advising_student' }, {}, 200],
    ['administrator', { ...ACCOUNT, role: 'administrator' }, {}, 200],
  ]) {
    await t.test(context, async (t) => {
      const state = setup(t, { user, students: [student(1)] });
      assert.equal((await signIn(options)).statusCode, expected);
      assert.equal(state.termReads, 0);
      assert.deepEqual(state.notifications, []);
    });
  }
});

test('login skips schedule reads when the deadline is not due, the term is absent, or the feature is off', async (t) => {
  for (const [context, options, termReads] of [
    ['too early', { now: '2026-12-28T23:59:59Z' }, 1],
    ['at the deadline', { now: DEADLINE }, 1],
    ['after the deadline', { now: '2027-01-02T00:00:00Z' }, 1],
    ['no active term', { term: null }, 1],
    ['disabled', { enabled: false }, 0],
  ]) {
    await t.test(context, async (t) => {
      const state = setup(t, { ...options, students: [student(1)] });
      assert.equal((await signIn()).statusCode, 200);
      assert.equal(state.termReads, termReads);
      assert.deepEqual(state.userFilters, []);
      assert.deepEqual(state.notifications, []);
    });
  }
});

test('a reminder read failure is logged and sign-in still succeeds', async (t) => {
  const state = setup(t);
  t.mock.method(AcademicTerm, 'findOne', () => { throw new Error('read failed'); });
  assert.equal((await signIn()).statusCode, 200);
  assert.equal(state.log.mock.callCount(), 1);
  assert.deepEqual(state.notifications, []);
});

test('a reminder write failure is logged and the next sign-in can send a reminder', async (t) => {
  const state = setup(t, { students: [student(1)] });
  state.notifyFails = true;
  assert.equal((await signIn()).statusCode, 200);
  assert.equal(state.log.mock.callCount(), 1);
  assert.deepEqual(state.notifications, []);
  state.notifyFails = false;
  assert.equal((await signIn()).statusCode, 200);
  assert.equal(state.notifications.length, 1);
});

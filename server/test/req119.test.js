import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import Notification from '../models/notificationModel.js';
import { assignAdvisor } from '../controllers/advisingStudentController.js';
import { listMyNotifications } from '../controllers/notificationController.js';

// Run with: node --import ./test/noDatabase.js --test test/req119.test.js
// #119 Part A - an advisor gets a notification when a coordinator assigns them an advising student.
const COORDINATOR = new mongoose.Types.ObjectId('111111111111111111111111');
const STUDENT = new mongoose.Types.ObjectId('222222222222222222222222');
const ADVISOR = new mongoose.Types.ObjectId('333333333333333333333333');
const OLD_ADVISOR = new mongoose.Types.ObjectId('444444444444444444444444');

// User.findById(...) is awaited directly or through .select(...)
const query = (doc) => ({ select: async () => doc, then: (resolve, reject) => Promise.resolve(doc).then(resolve, reject) });

function setup(t, { student = {}, advisor = {}, matchedCount = 1, createFails = false } = {}) {
  const users = {
    [STUDENT]: { _id: STUDENT, fullName: 'Youssef Ali', email: 'youssef.ali@student.guc.edu.eg', role: 'advising_student',
      studentId: '64-1234', assignedAdvisor: OLD_ADVISOR, ...student },
    [ADVISOR]: { _id: ADVISOR, fullName: 'Mona Khalil', email: 'mona.khalil@guc.edu.eg', role: 'advisor', isActive: true, ...advisor },
    [OLD_ADVISOR]: { _id: OLD_ADVISOR, fullName: 'Ahmed Fathy', email: 'ahmed.fathy@guc.edu.eg' },
  };
  t.mock.method(User, 'findById', (id) => query(users[id] ?? null));
  t.mock.method(User.collection, 'updateOne', async () => ({ matchedCount }));
  const created = [];
  t.mock.method(Notification, 'create', async (doc) => {
    if (createFails) throw new Error('write failed');
    created.push(doc);
    return doc;
  });
  const logged = [];
  t.mock.method(console, 'error', (...args) => logged.push(args.join(' ')));
  return { created, logged };
}

async function callAssign() {
  const req = { params: { id: String(STUDENT) }, body: { advisorId: String(ADVISOR) },
    user: { _id: COORDINATOR, fullName: 'Marwa Ezzat', role: 'coordinator' } };
  const res = { statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; } };
  let nextError;
  await assignAdvisor(req, res, (error) => { nextError = error; });
  return { res, nextError };
}

test('a successful assignment creates one notification for the new advisor only', async (t) => {
  const { created } = setup(t);
  const { res, nextError } = await callAssign();
  assert.equal(nextError, undefined);
  assert.equal(res.statusCode, 200);
  assert.equal(created.length, 1);
  assert.deepEqual(created[0], {
    recipient: ADVISOR,
    type: 'ADVISING_STUDENT_ASSIGNED',
    title: 'New advising student assigned',
    message: 'Marwa Ezzat assigned you Youssef Ali (64-1234).',
    link: `/students/${STUDENT}`,
  });
});

test('a student without a student ID is named without brackets', async (t) => {
  const { created } = setup(t, { student: { studentId: undefined } });
  await callAssign();
  assert.equal(created[0].message, 'Marwa Ezzat assigned you Youssef Ali.');
});

test('rejected assignments create no notification', async (t) => {
  const cases = [
    ['student is not an advising student', { student: { role: 'normal_student' } }, 400],
    ['advisor is deactivated', { advisor: { isActive: false } }, 409],
    ['student already has this advisor', { student: { assignedAdvisor: ADVISOR } }, 409],
    ['another request changed the advisor first', { matchedCount: 0 }, 409],
  ];
  for (const [name, options, status] of cases) {
    await t.test(name, async (st) => {
      const { created } = setup(st, options);
      const { res } = await callAssign();
      assert.equal(res.statusCode, status);
      assert.equal(created.length, 0);
    });
  }
});

test('a failed notification does not stop the assignment', async (t) => {
  const { created, logged } = setup(t, { createFails: true });
  const { res, nextError } = await callAssign();
  assert.equal(nextError, undefined);
  assert.equal(res.statusCode, 200);
  assert.equal(String(res.body.student.assignedAdvisor.id), String(ADVISOR));
  assert.equal(created.length, 0);
  assert.equal(logged.length, 1);
  assert.match(logged[0], /ADVISING_STUDENT_ASSIGNED/);
});

test('the model defaults type to GENERAL and rejects unknown types', async () => {
  const plain = new Notification({ recipient: ADVISOR, title: 'T', message: 'M' });
  assert.equal(plain.type, 'GENERAL');
  assert.equal(plain.link, undefined);
  const wrong = new Notification({ recipient: ADVISOR, type: 'NOT_A_TYPE', title: 'T', message: 'M' });
  await assert.rejects(wrong.validate(), /type/);
});

test('the list response includes type and link, with GENERAL and null for old notifications', async (t) => {
  const old = { _id: STUDENT, title: 'Old', message: 'Saved before #119', isRead: false, createdAt: new Date(0) };
  const fresh = { _id: OLD_ADVISOR, type: 'ADVISING_STUDENT_ASSIGNED', title: 'New', message: 'M',
    link: `/students/${STUDENT}`, isRead: false, createdAt: new Date(1) };
  t.mock.method(Notification, 'find', () => ({ sort: async () => [fresh, old] }));
  t.mock.method(Notification, 'countDocuments', async () => 2);
  let body;
  await listMyNotifications({ user: { _id: ADVISOR } }, { json: (value) => { body = value; } });
  assert.equal(body.notifications[0].type, 'ADVISING_STUDENT_ASSIGNED');
  assert.equal(body.notifications[0].link, `/students/${STUDENT}`);
  assert.equal(body.notifications[1].type, 'GENERAL');
  assert.equal(body.notifications[1].link, null);
});

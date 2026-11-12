import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import router from '../routes/slotChangeRequestRoutes.js';
import { listSlotChangeRequests } from '../controllers/slotChangeRequestController.js';

// Run with: node --import ./test/noDatabase.js --test test/req43.test.js
// #43 - Advisors see their assigned students' slot-change requests; Coordinators see all.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const TERM = oid(1);
const HESHAM = { _id: oid(2), fullName: 'Hesham Soliman', email: 'hesham.soliman@guc.edu.eg', role: 'advisor' };
const DALLAL = { _id: oid(3), fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg', role: 'advisor' };
const COORDINATOR = { _id: oid(4), fullName: 'Ayman Mohsen', email: 'ayman.mohsen@guc.edu.eg', role: 'coordinator' };
const SHAHD = oid(10);
const OMAR = oid(11);

const student = (id, fullName, studentId, advisor) => ({ _id: id, fullName, email: `${fullName.split(' ')[0].toLowerCase()}@student.guc.edu.eg`, studentId,
  assignedAdvisor: advisor ? { _id: advisor._id, fullName: advisor.fullName, email: advisor.email } : null });
const row = (n, who, status, extra = {}) => ({
  _id: oid(100 + n), student: who, academicTerm: TERM, course: oid(50), courseCode: 'CSEN 501', courseName: 'Data Base I',
  componentType: 'TUTORIAL', currentGroup: { groupId: oid(60), groupNumber: 12, meetings: [] }, note: '', status,
  submittedAt: new Date(`2026-11-0${n}T10:00:00Z`), withdrawnAt: null, response: null,
  // The advisor at submission, kept on the request; the list shows the current one instead.
  advisor: DALLAL._id, ...extra,
});

function query(value, calls = []) {
  const chain = { then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) };
  for (const method of ['select', 'session', 'lean', 'sort', 'populate']) {
    chain[method] = (...args) => { calls.push([method, ...args]); return chain; };
  }
  return chain;
}

function setup(t, { term = { _id: TERM }, assigned = [], rows = [] } = {}) {
  t.mock.method(AcademicTerm, 'findOne', () => query(term));
  const studentLookups = [];
  t.mock.method(User, 'find', (filter) => { studentLookups.push(filter); return query(assigned.map((_id) => ({ _id }))); });
  const finds = [];
  t.mock.method(SlotChangeRequest, 'find', (filter) => { const calls = []; finds.push({ filter, calls }); return query(rows, calls); });
  return { studentLookups, finds };
}

async function list(user) {
  const res = { statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; } };
  let nextError;
  await listSlotChangeRequests({ user }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

test('an Advisor sees only the requests of students currently assigned to them', async (t) => {
  const { studentLookups, finds } = setup(t, { assigned: [SHAHD], rows: [row(1, student(SHAHD, 'Shahd Reda', '49-5939', HESHAM), 'PENDING')] });
  const res = await list(HESHAM);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(studentLookups, [{ role: 'advising_student', assignedAdvisor: HESHAM._id }]);
  assert.deepEqual(finds[0].filter, { academicTerm: TERM, student: { $in: [SHAHD] } });
  assert.equal(res.body.requests.length, 1);
});

test('a reassigned student shows the current advisor, not the advisor at submission', async (t) => {
  setup(t, { assigned: [SHAHD], rows: [row(1, student(SHAHD, 'Shahd Reda', '49-5939', HESHAM), 'PENDING')] });
  const { body } = await list(HESHAM);
  assert.deepEqual(body.requests[0].advisor, { id: HESHAM._id, fullName: 'Hesham Soliman', email: 'hesham.soliman@guc.edu.eg' });
});

test('an Advisor with no assigned students gets an empty list without reading requests', async (t) => {
  const { finds } = setup(t, { assigned: [] });
  const { body } = await list(DALLAL);
  assert.deepEqual(body, { requests: [] });
  assert.equal(finds.length, 0);
});

test('a Coordinator sees every request in the active term', async (t) => {
  const { studentLookups, finds } = setup(t, { rows: [
    row(1, student(SHAHD, 'Shahd Reda', '49-5939', HESHAM), 'PENDING'),
    row(2, student(OMAR, 'Omar Adel', '52-1234', null), 'APPROVED'),
  ] });
  const { body } = await list(COORDINATOR);
  assert.equal(studentLookups.length, 0);
  assert.deepEqual(finds[0].filter, { academicTerm: TERM });
  assert.equal(body.requests.length, 2);
  assert.equal(body.requests[1].advisor, null);
});

test('all statuses are listed, oldest first', async (t) => {
  const rows = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'].map((status, i) => row(i + 1, student(SHAHD, 'Shahd Reda', '49-5939', HESHAM), status));
  const { finds } = setup(t, { rows });
  const { body } = await list(COORDINATOR);
  assert.deepEqual(body.requests.map((r) => r.status), ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']);
  assert.equal(finds[0].filter.status, undefined);
  assert.deepEqual(finds[0].calls.find(([m]) => m === 'sort'), ['sort', { submittedAt: 1, _id: 1 }]);
});

test('each request carries the fields search (#44) and filter (#45) need', async (t) => {
  setup(t, { rows: [row(1, student(SHAHD, 'Shahd Reda', '49-5939', HESHAM), 'PENDING')] });
  const { body } = await list(COORDINATOR);
  const [request] = body.requests;
  assert.equal(request.student.fullName, 'Shahd Reda');
  assert.equal(request.student.studentId, '49-5939');
  assert.equal(request.course.code, 'CSEN 501');
  assert.equal(request.status, 'PENDING');
  assert.equal(request.advisor.fullName, 'Hesham Soliman');
  assert.ok(request.submittedAt instanceof Date);
});

test('the student, their current advisor and the deciding staff member are filled in', async (t) => {
  const { finds } = setup(t, { rows: [] });
  await list(COORDINATOR);
  const populates = finds[0].calls.filter(([m]) => m === 'populate');
  assert.deepEqual(populates[0][1], { path: 'student', select: 'fullName email studentId assignedAdvisor',
    populate: { path: 'assignedAdvisor', select: 'fullName email' } });
  assert.deepEqual(populates[1].slice(1), ['response.decidedBy', 'fullName role']);
});

test('no active term means an empty list', async (t) => {
  const { finds } = setup(t, { term: null });
  const { body } = await list(COORDINATOR);
  assert.deepEqual(body, { requests: [] });
  assert.equal(finds.length, 0);
});

test('only Advisors and Coordinators may open the staff list', async () => {
  const layer = router.stack.find((l) => l.route?.path === '/' && l.route.methods.get);
  const roleCheck = layer.route.stack[1].handle;
  for (const [role, allowed] of [['advisor', true], ['coordinator', true], ['staff', false], ['advising_student', false], ['normal_student', false], ['administrator', false]]) {
    let passed = false;
    const res = { status() { return this; }, json() { return this; } };
    roleCheck({ user: { role } }, res, () => { passed = true; });
    assert.equal(passed, allowed, role);
  }
});

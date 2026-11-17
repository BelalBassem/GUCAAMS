import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import Notification from '../models/notificationModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import { listMySlotChangeRequests, withdrawSlotChangeRequest } from '../controllers/slotChangeRequestController.js';

// Run with: node --import ./test/noDatabase.js --test test/req41_42.test.js
// #41 - view my slot-change requests and the staff response. #42 - withdraw a Pending request.
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT = oid(1);
const ADVISOR = oid(2);
const TERM = oid(3);
const COORDINATOR = oid(4);
const REQUEST = oid(50);
const ME = { _id: STUDENT, fullName: 'Shahd Reda', email: 'shahd.reda@student.guc.edu.eg', studentId: '49-5939', role: 'advising_student' };

const group = (n) => ({ groupId: oid(100 + n), groupNumber: n, meetings: [{ day: 'Saturday', slot: 2, room: 'C7.201', weekPattern: 'EVERY_WEEK' }] });
const stored = (overrides = {}) => ({
  _id: REQUEST, student: STUDENT, academicTerm: TERM, advisingSchedule: oid(9), course: oid(5),
  courseCode: 'CSEN 501', courseName: 'Data Base I', componentType: 'TUTORIAL', currentGroup: group(12),
  note: 'Thursday would be better.', status: 'PENDING', submittedAt: new Date('2026-11-10T10:00:00Z'),
  withdrawnAt: null, response: null,
  advisor: { _id: ADVISOR, fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg' },
  ...overrides,
});

// A query that records its chained calls and can be awaited.
function query(value, calls = []) {
  const chain = {
    calls,
    then: (resolve, reject) => Promise.resolve(value).then(resolve, reject),
  };
  for (const method of ['select', 'session', 'lean', 'sort', 'populate']) {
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
  await handler({ user: ME, params: {}, ...req }, res, (error) => { nextError = error; });
  if (nextError) throw nextError;
  return res;
}

// ---- #41

function setupList(t, { term = { _id: TERM }, rows = [] } = {}) {
  t.mock.method(AcademicTerm, 'findOne', () => query(term));
  const finds = [];
  t.mock.method(SlotChangeRequest, 'find', (filter) => {
    const calls = [];
    finds.push({ filter, calls });
    return query(rows, calls);
  });
  return { finds };
}

test('#41 - lists my requests in the active term, newest first', async (t) => {
  const { finds } = setupList(t, { rows: [stored()] });
  const res = await call(listMySlotChangeRequests, {});
  assert.equal(res.statusCode, 200);
  assert.deepEqual(finds[0].filter, { student: STUDENT, academicTerm: TERM });
  assert.deepEqual(finds[0].calls.find(([m]) => m === 'sort'), ['sort', { submittedAt: -1 }]);
  const [request] = res.body.requests;
  assert.equal(request.status, 'PENDING');
  assert.deepEqual(request.course, { id: oid(5), code: 'CSEN 501', name: 'Data Base I' });
  assert.equal(request.currentGroup.groupNumber, 12);
  assert.equal(request.advisor.fullName, 'Dallal Abdelaziz');
  assert.equal(request.student.studentId, '49-5939');
  assert.equal(request.response, null);
  assert.equal(request.withdrawnAt, null);
});

test('#41 - an approved request shows who decided, the note and the replacement slot', async (t) => {
  setupList(t, { rows: [stored({
    status: 'APPROVED',
    response: { note: 'Moved to T7 on Thursday.', decidedAt: new Date('2026-11-11T09:00:00Z'),
      decidedBy: { _id: COORDINATOR, fullName: 'Ayman Mohsen', role: 'coordinator' }, replacementGroup: group(7) },
  })] });
  const { body } = await call(listMySlotChangeRequests, {});
  assert.deepEqual(body.requests[0].response, {
    note: 'Moved to T7 on Thursday.',
    decidedAt: new Date('2026-11-11T09:00:00Z'),
    decidedBy: { fullName: 'Ayman Mohsen', role: 'coordinator' },
    replacementGroup: group(7),
  });
});

test('#41 - a rejected request has a response with no replacement slot', async (t) => {
  setupList(t, { rows: [stored({
    status: 'REJECTED',
    response: { note: 'T13 is full.', decidedAt: new Date(), decidedBy: { fullName: 'Dallal Abdelaziz', role: 'advisor' }, replacementGroup: null },
  })] });
  const { body } = await call(listMySlotChangeRequests, {});
  assert.equal(body.requests[0].status, 'REJECTED');
  assert.equal(body.requests[0].response.replacementGroup, null);
  assert.equal(body.requests[0].response.decidedBy.role, 'advisor');
});

test('#41 - no active term means an empty list', async (t) => {
  const { finds } = setupList(t, { term: null });
  const { body } = await call(listMySlotChangeRequests, {});
  assert.deepEqual(body, { requests: [] });
  assert.equal(finds.length, 0);
});

test('#41 - the advisor and the deciding staff member are filled in', async (t) => {
  const { finds } = setupList(t, { rows: [] });
  await call(listMySlotChangeRequests, {});
  const populates = finds[0].calls.filter(([m]) => m === 'populate');
  assert.deepEqual(populates, [['populate', 'advisor', 'fullName email'], ['populate', 'response.decidedBy', 'fullName role']]);
});

// ---- #42

function setupWithdraw(t, { own = true, current = 'PENDING', stillPending = false, notifyFails = false, advisor = ADVISOR, currentAdvisor = advisor, advisorActive = true } = {}) {
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }));
  t.mock.method(User, 'findOneAndUpdate', () => query(ME));
  t.mock.method(User, 'findById', () => query({ ...ME, assignedAdvisor: currentAdvisor }));
  t.mock.method(User, 'findOne', (filter) => query(advisorActive && currentAdvisor && String(filter._id) === String(currentAdvisor) ? { _id: currentAdvisor } : null));
  const updates = [];
  t.mock.method(SlotChangeRequest, 'exists', (filter) => query(filter._id ? (own ? { _id: REQUEST } : null) : (stillPending ? { _id: oid(60) } : null)));
  t.mock.method(SlotChangeRequest, 'findOneAndUpdate', (filter, update) => {
    updates.push({ filter, update });
    return query(current === 'PENDING' ? { ...stored(), advisor, status: 'WITHDRAWN', withdrawnAt: update.$set.withdrawnAt } : null);
  });
  t.mock.method(SlotChangeRequest, 'find', () => query([stored({ status: 'WITHDRAWN', withdrawnAt: new Date() })]));
  const userUpdates = [];
  t.mock.method(User.collection, 'updateOne', async (filter, update) => { userUpdates.push({ filter, update }); return { matchedCount: 1 }; });
  const notifications = [];
  t.mock.method(Notification, 'create', async (doc) => {
    if (notifyFails) throw new Error('write failed');
    notifications.push(doc);
    return doc;
  });
  t.mock.method(console, 'error', () => {});
  return { updates, userUpdates, notifications };
}

const withdraw = (id = String(REQUEST)) => call(withdrawSlotChangeRequest, { params: { id } });

test('#42 - a Pending request becomes Withdrawn, only if it is still Pending', async (t) => {
  const { updates } = setupWithdraw(t);
  const res = await withdraw();
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.request.status, 'WITHDRAWN');
  assert.ok(res.body.request.withdrawnAt instanceof Date);
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].filter, { _id: String(REQUEST), student: STUDENT, status: 'PENDING' });
  assert.equal(updates[0].update.$set.status, 'WITHDRAWN');
  assert.ok(updates[0].update.$set.withdrawnAt instanceof Date);
});

test('#42 - approved, rejected or withdrawn requests cannot be withdrawn', async (t) => {
  for (const status of ['APPROVED', 'REJECTED', 'WITHDRAWN']) {
    await t.test(status, async (st) => {
      const { userUpdates, notifications } = setupWithdraw(st, { current: status });
      const res = await withdraw();
      assert.equal(res.statusCode, 409);
      assert.equal(res.body.code, 'NOT_PENDING');
      assert.equal(userUpdates.length, 0);
      assert.equal(notifications.length, 0);
    });
  }
});

test("#42 - another student's request is not found", async (t) => {
  const { updates } = setupWithdraw(t, { own: false });
  const res = await withdraw();
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'NOT_FOUND');
  assert.equal(updates.length, 0);
});

test('#42 - an invalid id is rejected before any database work', async (t) => {
  const { updates } = setupWithdraw(t);
  const res = await withdraw('not-an-id');
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.code, 'INVALID_ID');
  assert.equal(updates.length, 0);
});

test('#42 - the last Pending request removes SLOT_CHANGE and writes NONE when nothing is left', async (t) => {
  const { userUpdates } = setupWithdraw(t, { stillPending: false });
  await withdraw();
  assert.equal(userUpdates.length, 1);
  assert.deepEqual(userUpdates[0].filter, { _id: STUDENT, role: 'advising_student' });
  const { vars, in: result } = userUpdates[0].update[0].$set.pendingRequestTypes.$let;
  assert.deepEqual(vars.rest.$filter.cond, { $ne: ['$$this', 'SLOT_CHANGE'] });
  assert.deepEqual(result, { $cond: [{ $eq: [{ $size: '$$rest' }, 0] }, ['NONE'], '$$rest'] });
});

test('#42 - SLOT_CHANGE stays while another slot-change request is still Pending', async (t) => {
  const { userUpdates } = setupWithdraw(t, { stillPending: true });
  const res = await withdraw();
  assert.equal(res.statusCode, 200);
  assert.equal(userUpdates.length, 0);
});

test('#119 - the assigned advisor is told about the withdrawal', async (t) => {
  const { notifications } = setupWithdraw(t);
  await withdraw();
  assert.deepEqual(notifications, [{
    recipient: ADVISOR,
    type: 'SLOT_CHANGE_WITHDRAWN',
    title: 'Slot-change request withdrawn',
    message: 'Shahd Reda (49-5939) withdrew the request to change the CSEN 501 tutorial.',
    link: `/slot-change-requests/${REQUEST}`,
  }]);
});

test('#119 - a request without an advisor notifies nobody on withdrawal', async (t) => {
  const { notifications } = setupWithdraw(t, { advisor: null });
  const res = await withdraw();
  assert.equal(res.statusCode, 200);
  assert.equal(notifications.length, 0);
});

test('#119 - withdrawal notifies the current Advisor after reassignment, preserving the request history', async (t) => {
  const replacement = oid(88);
  const { notifications } = setupWithdraw(t, { currentAdvisor: replacement });
  await withdraw();
  assert.equal(notifications.length, 1);
  assert.equal(String(notifications[0].recipient), String(replacement));
  assert.notEqual(String(notifications[0].recipient), String(ADVISOR));
});

test('#119 - an inactive or removed current Advisor receives no withdrawal notification', async (t) => {
  const { notifications } = setupWithdraw(t, { advisorActive: false });
  assert.equal((await withdraw()).statusCode, 200);
  assert.deepEqual(notifications, []);
});

test('#42 - a failed notification does not undo the withdrawal', async (t) => {
  setupWithdraw(t, { notifyFails: true });
  const res = await withdraw();
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.request.status, 'WITHDRAWN');
});

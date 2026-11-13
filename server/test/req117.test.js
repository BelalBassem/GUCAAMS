import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Notification from '../models/notificationModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import Draft from '../models/draftScheduleModel.js';
import ExtraHours from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import WalletTransaction from '../models/walletTransactionModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import { builderFixture, id, idOf } from './advisingBuilderFixture.js';
import { readBuilderContext, readBuilderState, availableSlots, saveCourseSlots } from '../controllers/advisingScheduleService.js';
import { readyDraftSchedule, processDraftSchedule, reopenDraftSchedule } from '../controllers/advisingScheduleController.js';
import { decideExtraHoursRequest } from '../controllers/extraHoursRequestController.js';
import { payMyCharge } from '../controllers/extraHoursPaymentController.js';
import { decideExitExamRequest } from '../controllers/exitExamController.js';
import {
  notifySwapOpened, notifySwapCompleted, notifyScheduleStatus, notifySlotChangeDecision, notifyExtraHoursDecision,
  notifyExtraHoursPaid, notifyExtraHoursDeferred, notifyGraduationPlanDecision, notifyExitExamDecision,
} from '../config/notifications.js';

// Run with: node --import ./test/noDatabase.js --test test/req117.test.js
// #117 - students are notified about events on their own requests and schedule.

const STUDENT = new mongoose.Types.ObjectId('000000000000000000000001');
const OTHER = new mongoose.Types.ObjectId('000000000000000000000002');

function capture(t, { fail = false } = {}) {
  const sent = [];
  t.mock.method(Notification, 'create', async (doc) => {
    if (fail) throw new Error('write failed');
    sent.push(doc);
    return doc;
  });
  t.mock.method(console, 'error', () => {});
  return sent;
}

const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
async function call(handler, req) {
  const res = response();
  let failure;
  await handler({ params: {}, query: {}, body: {}, ...req }, res, (error) => { failure = error; });
  if (failure) throw failure;
  return res;
}

// ---- The messages

test('swap opened: only the requester is told, with a link to the swap page', async (t) => {
  const sent = capture(t);
  await notifySwapOpened(STUDENT);
  assert.deepEqual(sent, [{ recipient: STUDENT, type: 'SWAP_REQUEST_OPENED', title: 'Swap request opened',
    message: 'Your schedule swap request is open. You will be notified when another student takes it.', link: '/swap' }]);
});

test('swap completed: both students learn only their own new group', async (t) => {
  const sent = capture(t);
  await notifySwapCompleted({ requesterId: STUDENT, completerId: OTHER,
    requesterNewAssignment: { groupNumber: 2, tutorialNumber: 1 }, completerNewAssignment: { groupNumber: 1, tutorialNumber: 3 } });
  assert.deepEqual(sent.map((row) => [row.recipient, row.type, row.message]), [
    [STUDENT, 'SWAP_REQUEST_COMPLETED', 'Another student took your swap request. You are now in group 2, tutorial 1.'],
    [OTHER, 'SWAP_REQUEST_COMPLETED', 'You completed a schedule swap. You are now in group 1, tutorial 3.'],
  ]);
});

test('schedule status: ready, processed, and reopened with its reason', async (t) => {
  const sent = capture(t);
  await notifyScheduleStatus('READY_FOR_STUDENT_REVIEW', STUDENT);
  await notifyScheduleStatus('PROCESSED', STUDENT);
  await notifyScheduleStatus('REOPENED', STUDENT, 'Fix the lab group.');
  assert.deepEqual(sent.map((row) => row.type), ['SCHEDULE_READY_FOR_REVIEW', 'SCHEDULE_PROCESSED', 'SCHEDULE_REOPENED']);
  assert.ok(sent.every((row) => row.link === '/schedule' && row.recipient === STUDENT));
  assert.match(sent[2].message, /Reason: Fix the lab group\.$/);
});

test('slot-change decisions name the course and component, the new meeting and the note', async (t) => {
  const sent = capture(t);
  const base = { student: { id: STUDENT }, course: { code: 'MATH103' }, componentType: 'TUTORIAL' };
  await notifySlotChangeDecision({ ...base, status: 'APPROVED',
    response: { note: ' Wednesday works. ', replacementSlots: [{ day: 'wednesday', slot: 3 }] } });
  await notifySlotChangeDecision({ ...base, status: 'REJECTED', response: { note: '' } });
  assert.equal(sent[0].type, 'SLOT_CHANGE_APPROVED');
  assert.equal(sent[0].message, 'Your request to change the MATH103 tutorial was approved. Your new meeting is Wednesday, slot 3. Note: Wednesday works.');
  assert.equal(sent[1].type, 'SLOT_CHANGE_REJECTED');
  assert.equal(sent[1].message, 'Your request to change the MATH103 tutorial was rejected.');
  assert.ok(sent.every((row) => row.link === '/requests'));
});

test('extra-hours decisions, payment and deferral', async (t) => {
  const sent = capture(t);
  await notifyExtraHoursDecision({ studentId: STUDENT, status: 'APPROVED', totalHours: 3, note: 'Approved.' });
  await notifyExtraHoursDecision({ studentId: STUDENT, status: 'REJECTED', totalHours: 1, note: 'Over the limit.' });
  await notifyExtraHoursPaid(STUDENT, { totalAmount: 1600, totalHours: 2 }, 'RCPT-2026-AB12CD34');
  await notifyExtraHoursDeferred(STUDENT, { totalAmount: 1600, totalHours: 2, installment: 'Spring 2027' });
  assert.deepEqual(sent.map((row) => row.type), ['EXTRA_HOURS_APPROVED', 'EXTRA_HOURS_REJECTED', 'EXTRA_HOURS_PAID', 'EXTRA_HOURS_DEFERRED']);
  assert.equal(sent[0].message, 'Your request for 3 extra credit hours was approved. Choose how to pay on the Extra-hours Payment page. Note: Approved.');
  assert.equal(sent[1].message, 'Your request for 1 extra credit hour was rejected. Note: Over the limit.');
  assert.equal(sent[2].message, 'We received your payment of EGP 1600 for 2 extra credit hours. Receipt: RCPT-2026-AB12CD34.');
  assert.equal(sent[3].message, 'EGP 1600 for 2 extra credit hours will be added to your next installment (Spring 2027).');
  assert.ok(sent.every((row) => row.link === '/extra-hours'));
});

test('graduation-plan and exit-exam decisions', async (t) => {
  const sent = capture(t);
  await notifyGraduationPlanDecision({ studentId: STUDENT, decision: 'ACCEPTED', note: 'Looks good.' });
  await notifyGraduationPlanDecision({ studentId: STUDENT, decision: 'REJECTED', note: 'Move CSEN 702.' });
  await notifyExitExamDecision({ studentId: STUDENT, decision: 'APPROVED', courseCode: 'CSEN 702', note: 'Granted.' });
  await notifyExitExamDecision({ studentId: STUDENT, decision: 'REJECTED', courseCode: null, note: 'Not eligible.' });
  assert.deepEqual(sent.map((row) => row.type), ['GRADUATION_PLAN_ACCEPTED', 'GRADUATION_PLAN_REJECTED', 'EXIT_EXAM_APPROVED', 'EXIT_EXAM_REJECTED']);
  assert.equal(sent[1].message, 'Your graduation plan was returned to your advisor for changes. Note: Move CSEN 702.');
  assert.equal(sent[2].message, 'Your exit-exam request for CSEN 702 was approved. Note: Granted.');
  assert.equal(sent[3].message, 'Your exit-exam request was rejected. Note: Not eligible.');
  assert.ok(sent.every((row) => row.link === '/graduation-plan'));
});

test('every new type is accepted by the notification model', async () => {
  const types = ['SWAP_REQUEST_OPENED', 'SWAP_REQUEST_COMPLETED', 'SCHEDULE_READY_FOR_REVIEW', 'SLOT_CHANGE_APPROVED', 'SLOT_CHANGE_REJECTED',
    'SCHEDULE_PROCESSED', 'SCHEDULE_REOPENED', 'EXTRA_HOURS_APPROVED', 'EXTRA_HOURS_REJECTED', 'EXTRA_HOURS_PAID', 'EXTRA_HOURS_DEFERRED',
    'GRADUATION_PLAN_ACCEPTED', 'GRADUATION_PLAN_REJECTED', 'EXIT_EXAM_APPROVED', 'EXIT_EXAM_REJECTED'];
  for (const type of types) await new Notification({ recipient: STUDENT, type, title: 'T', message: 'M', link: '/x' }).validate();
});

test('no recipient means no notification; a failed write is logged and never thrown', async (t) => {
  const sent = capture(t);
  assert.equal(await notifySwapOpened(null), null);
  assert.equal(sent.length, 0);
  t.mock.restoreAll();
  capture(t, { fail: true });
  assert.equal(await notifyScheduleStatus('PROCESSED', STUDENT), null);
});

// ---- The hooks

async function readySchedule(t) {
  const f = builderFixture(t);
  const { course, offering } = f.addCourse();
  const days = ['saturday', 'sunday', 'monday', 'tuesday']; let at = 0;
  for (const [type, field] of Object.entries({ LECTURE: 'lectureHours', TUTORIAL: 'tutorialHours', LAB: 'labHours' })) {
    for (let n = 0; n < Math.floor(course[field] / 2) + course[field] % 2; n++) {
      f.addMeeting(offering, { type, day: days[Math.floor(at / 5)], slot: at % 5 + 1, pattern: 'everyWeek', group: at + 1 }); at++;
    }
  }
  const context = await readBuilderContext(f.draft._id, f.advisor);
  const slots = availableSlots(context, await readBuilderState(context), idOf(offering)).slots.map((row) => row.slotId);
  await saveCourseSlots(f.draft._id, f.advisor, idOf(offering), slots, 0);
  t.mock.method(ScheduleActivity, 'create', async ([doc]) => [doc]);
  const revision = () => f.store.get(Draft).find((row) => idOf(row) === idOf(f.draft._id)).revision;
  return { f, revision };
}

test('hook: marking Ready notifies the student once; repeating it sends nothing', async (t) => {
  const { f, revision } = await readySchedule(t);
  const sent = capture(t);
  const params = { draftId: f.draft._id };
  assert.equal((await call(readyDraftSchedule, { params, body: { expectedRevision: revision() }, user: f.advisor })).statusCode, 200);
  assert.equal((await call(readyDraftSchedule, { params, body: { expectedRevision: revision() }, user: f.advisor })).body.unchanged, true);
  assert.deepEqual(sent.map((row) => [idOf(row.recipient), row.type]), [[idOf(f.student._id), 'SCHEDULE_READY_FOR_REVIEW']]);
});

test('hook: processing and reopening notify the student; a refused action sends nothing', async (t) => {
  const { f, revision } = await readySchedule(t);
  f.coordinator.email = 'coordinator@guc.edu.eg';
  const params = { draftId: f.draft._id };
  await call(readyDraftSchedule, { params, body: { expectedRevision: revision() }, user: f.advisor });
  const sent = capture(t);
  assert.equal((await call(reopenDraftSchedule, { params, body: { expectedRevision: revision(), reason: 'x' }, user: f.advisor })).statusCode, 409);
  assert.equal(sent.length, 0, 'reopening a Ready schedule is refused and notifies nobody');
  assert.equal((await call(processDraftSchedule, { params, body: { expectedRevision: revision() }, user: f.advisor })).statusCode, 200);
  assert.equal((await call(reopenDraftSchedule, { params, body: { expectedRevision: revision(), reason: 'Fix the lab.' }, user: f.coordinator })).statusCode, 200);
  assert.deepEqual(sent.map((row) => row.type), ['SCHEDULE_PROCESSED', 'SCHEDULE_REOPENED']);
  assert.match(sent[1].message, /Reason: Fix the lab\.$/);
});

test('hook: a rejected extra-hours request notifies the student after the decision', async (t) => {
  const f = builderFixture(t);
  const request = { _id: id(600), draft: f.draft._id, student: f.student._id, requestedBy: f.advisor._id, academicTerm: f.term._id,
    semesterNumber: 6, courses: [{ courseId: id(601), offeringId: id(602), code: 'C1', name: 'Course', creditHours: 6, hours: 2, repeated: false, pricePerHour: 800, subtotal: 1600 }],
    totalHours: 2, totalCost: 1600, status: 'PENDING', isPaid: false };
  f.store.get(ExtraHours).push(request);
  const sent = capture(t);
  const res = await call(decideExtraHoursRequest('REJECTED'), { user: f.coordinator, params: { id: request._id }, body: { note: 'Over the limit.' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(sent.map((row) => [idOf(row.recipient), row.type]), [[idOf(f.student._id), 'EXTRA_HOURS_REJECTED']]);
  assert.match(sent[0].message, /Note: Over the limit\.$/);
});

test('hook: a wallet payment notifies the student; a started gateway checkout does not', async (t) => {
  const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
  const student = { _id: oid(1), role: 'advising_student', fullName: 'Fares Hazem', email: 'f@student.guc.edu.eg' };
  const approved = { _id: oid(50), student: oid(1), academicTerm: { _id: oid(5), name: 'Winter 2026' }, status: 'APPROVED',
    totalHours: 2, totalCost: 1600, isPaid: false, courses: [] };
  const charge = { _id: oid(70), request: oid(50), totalHours: 2, totalAmount: 1600, settlementStatus: 'AWAITING_PAYMENT_CHOICE', attempts: [] };
  const chain = (value) => { const q = { then: (ok, no) => Promise.resolve(value).then(ok, no) }; for (const m of ['select', 'session', 'lean', 'populate']) q[m] = () => q; return q; };
  t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async (work) => work(), endSession: async () => {} }));
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(ExtraHours, 'findOne', () => chain(approved));
  t.mock.method(ExtraHours, 'updateOne', async () => ({ modifiedCount: 1 }));
  t.mock.method(ExtraHoursCharge, 'findOne', () => chain(charge));
  t.mock.method(ExtraHoursCharge, 'findOneAndUpdate', async (filter, update) => ({ ...charge, ...update.$set }));
  t.mock.method(Wallet, 'findOneAndUpdate', async () => ({ _id: oid(80), userId: oid(1), balance: 400 }));
  t.mock.method(WalletTransaction, 'create', async ([doc]) => [{ _id: oid(90), ...doc }]);
  const sent = capture(t);
  const res = await call(payMyCharge, { user: student, params: { requestId: String(oid(50)) }, body: { method: 'WALLET' } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(sent.map((row) => [idOf(row.recipient), row.type]), [[idOf(student._id), 'EXTRA_HOURS_PAID']]);
  assert.match(sent[0].message, /EGP 1600 for 2 extra credit hours\. Receipt: RCPT-/);
});

test('hook: an exit-exam decision notifies the student; a repeated decision does not', async (t) => {
  const decided = { _id: id(800), status: 'APPROVED', responseNote: 'Granted.', student: { _id: STUDENT, fullName: 'S', email: 's@x', studentId: '58-1' },
    course: { _id: id(801), code: 'CSEN 702', name: 'Microprocessors' }, createdAt: new Date() };
  let stored = decided;
  t.mock.method(ExitExamRequest, 'findOneAndUpdate', () => ({ populate: async () => stored }));
  t.mock.method(ExitExamRequest, 'exists', async () => true);
  const sent = capture(t);
  const req = { params: { id: String(id(800)) }, body: { decision: 'APPROVED', responseNote: 'Granted.' }, user: { _id: OTHER, role: 'coordinator' } };
  assert.equal((await call(decideExitExamRequest, req)).statusCode, 200);
  stored = null;
  assert.equal((await call(decideExitExamRequest, req)).statusCode, 409);
  assert.deepEqual(sent.map((row) => [row.recipient, row.type, row.message]),
    [[STUDENT, 'EXIT_EXAM_APPROVED', 'Your exit-exam request for CSEN 702 was approved. Note: Granted.']]);
});

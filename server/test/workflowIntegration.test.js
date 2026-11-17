import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { builderFixture, id } from './advisingBuilderFixture.js';
import Draft from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import SlotRequest from '../models/slotChangeRequestModel.js';
import Removal from '../models/mandatoryCourseRemovalRequestModel.js';
import Extra from '../models/extraHoursRequestModel.js';
import Charge from '../models/extraHoursChargeModel.js';
import ExitExam from '../models/exitExamRequestModel.js';
import Room from '../models/roomModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import { readWorkflowState, readWorkflowStates } from '../controllers/workflowStatusService.js';
import { getBuilder, availableSlots, readBuilderContext, readBuilderState, saveCourseSlots, markBuilderReady } from '../controllers/advisingScheduleService.js';
import { getMyProfile, listStudents } from '../controllers/userController.js';
import { getAdvisingStudent, listAdvisingStudents } from '../controllers/advisingStudentController.js';
import { getAdvisingSummary } from '../controllers/advisingSummaryController.js';
import { getStudentSchedule, getMyRegisteredCourses } from '../controllers/scheduleController.js';
import draftRoutes from '../routes/draftScheduleRoutes.js';

const response = () => ({ statusCode: 200, status(value) { this.statusCode = value; return this; }, json(body) { this.body = body; return this; } });
async function call(handler, req) {
  const res = response();
  await handler({ params: {}, query: {}, ...req }, res, (error) => { throw error; }); return res;
}
async function ready(f) {
  const { offering } = f.addCourse({ hours: [2, 0, 0] });
  f.addMeeting(offering);
  const context = await readBuilderContext(f.draft._id, f.advisor);
  const slots = availableSlots(context, await readBuilderState(context), offering._id).slots;
  await saveCourseSlots(f.draft._id, f.advisor, offering._id, slots.map((slot) => slot.slotId), 0);
  await markBuilderReady(f.draft._id, f.advisor, 1);
  f.writes.length = 0;
  return offering;
}

test('profile, directories, advising details and #59 return the same validated workflow', async (t) => {
  const f = builderFixture(t); await ready(f);
  const profileUser = { ...f.student, populate: async () => {} };
  const profile = (await call(getMyProfile, { user: profileUser })).body;
  const directory = (await call(listStudents, {})).body.find((row) => String(row.id) === f.student._id);
  const detail = (await call(getAdvisingStudent, { params: { id: f.student._id } })).body.student;
  const summary = (await call(getAdvisingSummary, { params: { studentId: f.student._id } })).body;
  for (const row of [profile, directory, detail, summary]) {
    assert.deepEqual(row.workflowStatuses, ['READY_FOR_STUDENT_REVIEW', 'READY_TO_PROCESS']);
    assert.deepEqual(row.blockingSteps, []);
    assert.equal(row.academicTerm.id, f.term._id);
  }
  assert.equal(summary.allowance.allowed, 30);
  assert.equal(summary.allowance.extra, 0);
  assert.deepEqual(f.writes, []);
});

test('all current request types and simultaneous blockers are derived and filterable', async (t) => {
  const f = builderFixture(t); await ready(f);
  const scope = { student: f.student._id, academicTerm: f.term._id, status: 'PENDING', updatedAt: '2027-02-02T12:00:00Z' };
  f.store.get(SlotRequest).push({ ...scope, _id: id(100) });
  f.store.get(Removal).push({ ...scope, _id: id(101) });
  f.store.get(Extra).push({ ...scope, _id: id(102) }, { ...scope, _id: id(103), status: 'APPROVED', totalHours: 1, courses: [] });
  f.store.get(ExitExam).push({ ...scope, _id: id(104) });
  const state = await readWorkflowState(f.student);
  assert.deepEqual(state.workflowStatuses, ['READY_FOR_STUDENT_REVIEW', 'CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE']);
  assert.deepEqual(state.blockingSteps, ['CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE']);
  assert.deepEqual(state.pendingRequestTypes, ['SLOT_CHANGE', 'MANDATORY_COURSE_REMOVAL', 'EXTRA_HOURS', 'EXIT_EXAM']);
  for (const blockingStep of state.blockingSteps) assert.equal((await call(listStudents, { query: { blockingStep } })).body.length, 1);
  assert.equal((await call(listStudents, { query: { blockingStep: 'none' } })).body.length, 0);
  for (const pendingRequestType of state.pendingRequestTypes) {
    const res = await call(listAdvisingStudents, { user: f.advisor, query: { pendingRequestType, scheduleStatus: 'Pending Approval' } });
    assert.equal(res.body.students.length, 1);
  }
});

test('readiness validates actual seats and funding; configuration failures do not break directory reads', async (t) => {
  const f = builderFixture(t); await ready(f);
  f.store.get(Room).length = 0;
  const state = await readWorkflowState(f.student);
  assert.deepEqual(state.workflowStatuses, ['READY_FOR_STUDENT_REVIEW']);
  assert.deepEqual(state.blockingSteps, ['SCHEDULE_INVALID']);
  assert.ok(state.validationIssues.some((issue) => issue.code === 'SLOT_ROOM_UNAVAILABLE'));
  f.student.major = null;
  const rows = (await call(listStudents, {})).body;
  assert.deepEqual(rows[0].blockingSteps, ['SCHEDULE_INVALID']);
  assert.deepEqual(f.writes, []);
});

test('paid and deferred funding resolve payment blockers; term seat data is read once for a batch', async (t) => {
  const f = builderFixture(t); await ready(f);
  const second = { ...f.student, _id: id(900) };
  f.store.get(User).push(second);
  f.store.get(Draft).push({ ...f.draft, _id: id(901), student: second._id });
  f.store.get(Extra).push({ _id: id(902), draft: f.draft._id, student: f.student._id, academicTerm: f.term._id,
    status: 'APPROVED', hoursActivated: true, totalHours: 1, courses: [] });
  f.store.get(Charge).push({ _id: id(903), request: id(902), settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT' });
  Lecture.find.mock.resetCalls();
  const { states } = await readWorkflowStates([f.student, second]);
  assert.ok(states.get(f.student._id).workflowStatuses.includes('DEFERRED_TO_NEXT_INSTALLMENT'));
  assert.ok([...states.values()].every((state) => state.workflowStatuses.includes('READY_TO_PROCESS')));
  assert.equal(Lecture.find.mock.callCount(), 1);
  assert.deepEqual(f.writes, []);
});

test('#31 Administrator and assigned staff read drafts, Ready and Processed; students only read their own shared courses', async (t) => {
  const f = builderFixture(t); await ready(f);
  const admin = { _id: id(950), role: 'administrator' };
  for (const status of ['DRAFT', 'READY_FOR_STUDENT_REVIEW', 'PROCESSED']) {
    f.draft.status = status;
    for (const user of [admin, f.advisor, f.coordinator]) {
      const res = await call(getStudentSchedule, { user, params: { studentId: f.student._id } });
      assert.equal(res.statusCode, 200); assert.equal(res.body.timetable.length, 1);
      assert.equal(res.body.status, status);
    }
    const courses = await call(getMyRegisteredCourses, { user: f.student });
    assert.equal(courses.statusCode, status === 'DRAFT' ? 404 : 200);
    if (status !== 'DRAFT') {
      assert.equal(courses.body.totalCreditHours, 2);
      assert.equal(courses.body.courses.length, 1);
      assert.equal(courses.body.courses[0].details.LECTURE[0].meetings[0].slot, 1);
    }
  }
  assert.equal((await call(getStudentSchedule, { user: { ...f.advisor, _id: id(951) }, params: { studentId: f.student._id } })).statusCode, 403);
  assert.equal((await call(getStudentSchedule, { user: { ...f.student, _id: id(952) }, params: { studentId: f.student._id } })).statusCode, 403);
  assert.deepEqual(f.writes, []);
});

test('#31 Administrator cannot create, edit, share, process or reopen advising schedules', async (t) => {
  const f = builderFixture(t);
  const admin = { _id: id(950), role: 'administrator', isActive: true, tokenVersion: 0 };
  f.store.get(User).push(admin);
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'workflow-test-secret';
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  const token = jwt.sign({ sub: admin._id, ver: 0 }, process.env.JWT_SECRET);
  for (const [method, url] of [['POST', '/'], ['PUT', `/${f.draft._id}/courses/${id(999)}/slots`],
    ['POST', `/${f.draft._id}/ready-for-review`], ['POST', `/${f.draft._id}/process`], ['POST', `/${f.draft._id}/reopen`]]) {
    const result = await new Promise((resolve, reject) => {
      const res = response(); res.json = function (body) { this.body = body; resolve(this); return this; };
      draftRoutes.handle({ method, url, body: {}, get: () => `Bearer ${token}` }, res, (error) => error ? reject(error) : resolve(res));
    });
    assert.equal(result.statusCode, 403, url);
  }
  assert.deepEqual(f.writes, []);
});

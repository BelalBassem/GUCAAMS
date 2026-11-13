import test from 'node:test';
import assert from 'node:assert/strict';
import Draft from '../models/draftScheduleModel.js';
import Term from '../models/termModel.js';
import Removal from '../models/mandatoryCourseRemovalRequestModel.js';
import ExtraHours from '../models/extraHoursRequestModel.js';
import SlotRequest from '../models/slotChangeRequestModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import { builderFixture, id, idOf } from './advisingBuilderFixture.js';
import { readBuilderContext, readBuilderState, availableSlots, saveCourseSlots, markBuilderReady,
  processBuilder, reopenBuilder } from '../controllers/advisingScheduleService.js';
import { processDraftSchedule, reopenDraftSchedule } from '../controllers/advisingScheduleController.js';
import { getStudentSchedule, getMyRegisteredCourses, downloadMySchedule } from '../controllers/scheduleController.js';
import { getMySlotChangeOptions, createSlotChangeRequest } from '../controllers/slotChangeRequestController.js';
import builderRoutes from '../routes/draftScheduleRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req81_82.test.js
// #81 - process a valid advising schedule. #82 - reopen a processed schedule with a reason.

const response = () => ({ statusCode: 200, headers: {}, status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; }, setHeader(name, value) { this.headers[name] = value; },
  send(body) { this.body = body; return this; } });
async function call(handler, req) { const res = response(); await handler({ params: {}, query: {}, ...req }, res, (error) => { throw error; }); return res; }
const errorCode = (code) => (error) => error.status === 409 && error.code === code;
const draftRow = (f) => f.store.get(Draft).find((row) => idOf(row) === idOf(f.draft._id));
const revisionOf = (f) => draftRow(f).revision ?? 0;

function fill(f, offering, course) {
  const days = ['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday']; let at = 0;
  for (const [type, field] of Object.entries({ LECTURE: 'lectureHours', TUTORIAL: 'tutorialHours', LAB: 'labHours' })) {
    for (let n = 0; n < Math.floor(course[field] / 2) + course[field] % 2; n++) {
      f.addMeeting(offering, { type, day: days[Math.floor(at / 5)], slot: at % 5 + 1,
        pattern: n >= Math.floor(course[field] / 2) ? 'oddWeeks' : 'everyWeek', group: at + 1 }); at++;
    }
  }
}

// A valid, complete schedule saved by the Advisor. ready: also mark it Ready for Student Review.
async function setup(t, { ready = true } = {}) {
  const f = builderFixture(t);
  f.coordinator.email = 'coordinator@guc.edu.eg';
  const { course, offering } = f.addCourse();
  fill(f, offering, course);
  const context = await readBuilderContext(f.draft._id, f.advisor);
  const slots = availableSlots(context, await readBuilderState(context), idOf(offering)).slots.map((row) => row.slotId);
  await saveCourseSlots(f.draft._id, f.advisor, idOf(offering), slots, 0);
  if (ready) await markBuilderReady(f.draft._id, f.advisor, revisionOf(f));
  const activities = [];
  t.mock.method(ScheduleActivity, 'create', async ([data], options) => {
    assert.ok(options?.session, 'history is written inside the transaction');
    const entry = new ScheduleActivity(data); await entry.validate(); activities.push(entry.toObject()); return [entry];
  });
  return { f, course, offering, slots, activities };
}

const request = (f, extra) => ({ _id: id(700 + Math.floor(Math.random() * 1000)), student: f.student._id, academicTerm: f.term._id, ...extra });

// ---- #81 process

test('#81 - a Ready, valid schedule becomes Processed and the action is recorded', async (t) => {
  const { f, activities } = await setup(t);
  const before = revisionOf(f);
  const result = await processBuilder(f.draft._id, f.coordinator, before);
  assert.equal(result.unchanged, false);
  assert.equal(result.schedule.status, 'PROCESSED');
  assert.equal(result.schedule.revision, before + 1);
  assert.equal(draftRow(f).status, 'PROCESSED');
  assert.equal(activities.length, 1);
  const [entry] = activities;
  assert.equal(entry.action, 'PROCESSED');
  assert.equal(entry.scheduleRevision, before + 1);
  assert.equal(idOf(entry.student), idOf(f.student._id));
  assert.equal(idOf(entry.draft), idOf(f.draft._id));
  assert.equal(entry.reason, null);
  assert.deepEqual({ ...entry.performedBy, user: idOf(entry.performedBy.user) },
    { user: idOf(f.coordinator._id), fullName: 'Coordinator', email: 'coordinator@guc.edu.eg', role: 'coordinator' });
});

test('#81 - the assigned Advisor can process; seats stay reserved and nothing else is written', async (t) => {
  const { f, activities } = await setup(t);
  f.writes.length = 0;
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  assert.deepEqual([...new Set(f.writes)], ['DraftSchedule']);
  assert.equal(draftRow(f).selectedMeetings.length > 0, true);
  assert.deepEqual(activities[0].performedBy.role, 'advisor');
  assert.equal(activities[0].performedBy.email, 'advisor@guc.edu.eg');
});

test('#81 - a Draft cannot be processed before it is marked Ready for Student Review', async (t) => {
  const { f, activities } = await setup(t, { ready: false });
  await assert.rejects(processBuilder(f.draft._id, f.advisor, revisionOf(f)), errorCode('SCHEDULE_NOT_READY'));
  assert.equal(draftRow(f).status, 'DRAFT');
  assert.equal(activities.length, 0);
});

test('#81 - pending requests and unresolved payment choices block processing', async (t) => {
  const cases = [
    ['a pending slot-change request', SlotRequest, { status: 'PENDING' }, 'SLOT_CHANGE_PENDING'],
    ['a pending mandatory-course removal', Removal, { status: 'PENDING' }, 'MANDATORY_REMOVAL_PENDING'],
    ['a pending extra-hours request', ExtraHours, { status: 'PENDING', isPaid: false }, 'EXTRA_HOURS_PENDING'],
    ['approved extra hours not paid yet', ExtraHours, { status: 'APPROVED', isPaid: false }, 'EXTRA_HOURS_PAYMENT_PENDING'],
    ['approved extra hours whose activation was revoked (#102)', ExtraHours, { status: 'APPROVED', isPaid: false, hoursActivated: false }, 'EXTRA_HOURS_PAYMENT_PENDING'],
  ];
  for (const [label, Model, fields, code] of cases) {
    await t.test(label, async (st) => {
      const { f, activities } = await setup(st);
      f.store.get(Model).push(request(f, fields));
      const res = await call(processDraftSchedule, { params: { draftId: f.draft._id }, body: { expectedRevision: revisionOf(f) }, user: f.advisor });
      assert.equal(res.statusCode, 409);
      assert.equal(res.body.code, 'PROCESSING_BLOCKED');
      assert.deepEqual(res.body.blockers.map((row) => row.code), [code]);
      assert.equal(res.body.blockers[0].count, 1);
      assert.equal(draftRow(f).status, 'READY_FOR_STUDENT_REVIEW');
      assert.equal(activities.length, 0);
    });
  }
});

test('#81 - every blocker is reported together', async (t) => {
  const { f } = await setup(t);
  f.store.get(SlotRequest).push(request(f, { status: 'PENDING' }), request(f, { status: 'PENDING' }));
  f.store.get(ExtraHours).push(request(f, { status: 'APPROVED', isPaid: false }));
  const error = await processBuilder(f.draft._id, f.advisor, revisionOf(f)).catch((caught) => caught);
  assert.deepEqual(error.blockers.map((row) => [row.code, row.count]), [['SLOT_CHANGE_PENDING', 2], ['EXTRA_HOURS_PAYMENT_PENDING', 1]]);
});

test('#81 - resolved requests, other terms and other students do not block', async (t) => {
  const { f } = await setup(t);
  f.store.get(SlotRequest).push(request(f, { status: 'APPROVED' }), request(f, { status: 'REJECTED' }), request(f, { status: 'WITHDRAWN' }),
    request(f, { status: 'PENDING', academicTerm: f.past._id }), request(f, { status: 'PENDING', student: id(99) }));
  f.store.get(Removal).push(request(f, { status: 'APPROVED' }), request(f, { status: 'REJECTED' }));
  f.store.get(ExtraHours).push(request(f, { status: 'APPROVED', isPaid: true }), request(f, { status: 'REJECTED', isPaid: false }),
    // Mariam #92: hours deferred to the next installment are activated without being paid.
    request(f, { status: 'APPROVED', isPaid: false, hoursActivated: true }));
  const result = await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  assert.equal(result.schedule.status, 'PROCESSED');
});

test('#81 - validation runs again: a Ready schedule edited into an invalid one cannot be processed', async (t) => {
  const { f, offering, slots, activities } = await setup(t);
  // #80 keeps a Ready schedule Ready after Advisor edits, even when the edit leaves it incomplete.
  await saveCourseSlots(f.draft._id, f.advisor, idOf(offering), slots.slice(0, 1), revisionOf(f));
  assert.equal(draftRow(f).status, 'READY_FOR_STUDENT_REVIEW');
  const res = await call(processDraftSchedule, { params: { draftId: f.draft._id }, body: { expectedRevision: revisionOf(f) }, user: f.advisor });
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.code, 'SCHEDULE_INVALID');
  assert.ok(res.body.issues.some((issue) => issue.code === 'MISSING_REQUIRED_SLOTS'));
  assert.equal(activities.length, 0);
});

test('#81 - a stale revision is refused; repeating with the current revision changes nothing', async (t) => {
  const { f, activities } = await setup(t);
  const revision = revisionOf(f);
  await assert.rejects(processBuilder(f.draft._id, f.advisor, revision - 1), errorCode('SCHEDULE_CHANGED'));
  await processBuilder(f.draft._id, f.advisor, revision);
  const again = await processBuilder(f.draft._id, f.advisor, revision + 1);
  assert.equal(again.unchanged, true);
  assert.equal(revisionOf(f), revision + 1);
  assert.equal(activities.length, 1);
});

test('#81 - a processed schedule cannot be edited or marked Ready again', async (t) => {
  const { f, offering, slots } = await setup(t);
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  await assert.rejects(saveCourseSlots(f.draft._id, f.advisor, idOf(offering), slots.slice(0, 1), revisionOf(f)), errorCode('SCHEDULE_NOT_EDITABLE'));
  await assert.rejects(markBuilderReady(f.draft._id, f.advisor, revisionOf(f)), errorCode('SCHEDULE_NOT_EDITABLE'));
});

test('#81 - after processing the student sees the final schedule and can download it', async (t) => {
  const { f } = await setup(t);
  const view = { params: { studentId: f.student._id }, user: f.student };
  let res = await call(getStudentSchedule, view);
  assert.equal(res.body.processed, false);
  assert.equal(res.body.exportable, false);
  assert.equal((await call(downloadMySchedule, { user: f.student })).statusCode, 403, 'Ready is not downloadable');

  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  res = await call(getStudentSchedule, view);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'PROCESSED');
  assert.equal(res.body.processed, true);
  assert.equal(res.body.exportable, true);
  assert.equal(res.body.timetable.length, 1);
  assert.equal((await call(getMyRegisteredCourses, { user: f.student })).body.totalCreditHours, 6);

  const file = await call(downloadMySchedule, { user: f.student });
  assert.equal(file.statusCode, 200);
  assert.equal(file.headers['Content-Type'], 'application/pdf');
  assert.match(file.headers['Content-Disposition'], /schedule-61-1234-Spring-2027\.pdf/);
  assert.equal(file.body.subarray(0, 4).toString(), '%PDF');
});

test('#81 - after processing the student cannot submit a new slot-change request', async (t) => {
  const { f, course } = await setup(t);
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  const options = await call(getMySlotChangeOptions, { user: f.student });
  assert.equal(options.body.canRequest, false);
  assert.equal(options.body.lockedCode, 'SCHEDULE_PROCESSED');
  const created = await call(createSlotChangeRequest, { user: f.student, body: { courseId: idOf(course), componentType: 'TUTORIAL' } });
  assert.equal(created.statusCode, 409);
  assert.equal(created.body.code, 'SCHEDULE_PROCESSED');
  assert.equal(f.store.get(SlotRequest).length, 0);
});

// ---- #82 reopen

test('#82 - reopening returns the schedule to Draft, hides it and records the reason', async (t) => {
  const { f, activities } = await setup(t);
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  const before = revisionOf(f);
  const res = await call(reopenDraftSchedule, { params: { draftId: f.draft._id }, user: f.coordinator,
    body: { expectedRevision: before, reason: '  Student changed major.  ' } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.schedule.status, 'DRAFT');
  assert.equal(res.body.schedule.revision, before + 1);
  assert.equal(draftRow(f).selectedMeetings.length > 0, true, 'meetings and seats are kept');
  assert.equal(activities[1].action, 'REOPENED');
  assert.equal(activities[1].reason, 'Student changed major.');
  assert.equal(activities[1].scheduleRevision, before + 1);
  assert.equal(activities[1].performedBy.role, 'coordinator');

  assert.equal((await call(getStudentSchedule, { params: { studentId: f.student._id }, user: f.student })).statusCode, 404);
  assert.equal((await call(downloadMySchedule, { user: f.student })).statusCode, 404);
  const options = await call(getMySlotChangeOptions, { user: f.student });
  assert.equal(options.body.lockedCode, 'NOT_IN_REVIEW');
});

test('#82 - a reopened schedule can be edited, shared and processed again', async (t) => {
  const { f, offering, slots, activities } = await setup(t);
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  await reopenBuilder(f.draft._id, f.advisor, revisionOf(f), 'Fix the lab group.');
  await saveCourseSlots(f.draft._id, f.advisor, idOf(offering), slots.slice(0, 1), revisionOf(f));
  await saveCourseSlots(f.draft._id, f.advisor, idOf(offering), slots, revisionOf(f));
  await markBuilderReady(f.draft._id, f.advisor, revisionOf(f));
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  assert.deepEqual(activities.map((row) => row.action), ['PROCESSED', 'REOPENED', 'PROCESSED']);
  assert.ok(activities[2].scheduleRevision > activities[0].scheduleRevision);
});

test('#82 - only a processed schedule can be reopened', async (t) => {
  for (const ready of [false, true]) {
    await t.test(ready ? 'Ready' : 'Draft', async (st) => {
      const { f, activities } = await setup(st, { ready });
      await assert.rejects(reopenBuilder(f.draft._id, f.advisor, revisionOf(f), 'Reason'), errorCode('SCHEDULE_NOT_PROCESSED'));
      assert.equal(activities.length, 0);
    });
  }
});

test('#82 - a reason is required, has no length limit, and unknown fields are refused', async (t) => {
  const { f } = await setup(t);
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  const params = { draftId: f.draft._id };
  for (const body of [{ expectedRevision: revisionOf(f) }, { expectedRevision: revisionOf(f), reason: '   ' },
    { expectedRevision: revisionOf(f), reason: 'ok', status: 'DRAFT' },
    { reason: 'no revision' }]) {
    const res = await call(reopenDraftSchedule, { params, body, user: f.advisor });
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(res.body.code, 'INVALID_REQUEST');
  }
  assert.equal((await call(reopenDraftSchedule, { params, body: { expectedRevision: revisionOf(f), reason: 'x'.repeat(5000) }, user: f.advisor })).statusCode, 200);
});

test('#82 - a stale revision is refused', async (t) => {
  const { f } = await setup(t);
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  await assert.rejects(reopenBuilder(f.draft._id, f.advisor, revisionOf(f) - 1, 'Reason'), errorCode('SCHEDULE_CHANGED'));
  assert.equal(draftRow(f).status, 'PROCESSED');
});

// ---- both

test('another Advisor cannot process or reopen; an archived term refuses both', async (t) => {
  const { f } = await setup(t);
  const other = { _id: id(50), role: 'advisor', isActive: true, fullName: 'Other', email: 'other@guc.edu.eg' };
  await assert.rejects(processBuilder(f.draft._id, other, revisionOf(f)), (error) => error.status === 403 && error.code === 'NOT_ASSIGNED_ADVISOR');
  await processBuilder(f.draft._id, f.advisor, revisionOf(f));
  await assert.rejects(reopenBuilder(f.draft._id, other, revisionOf(f), 'Reason'), (error) => error.status === 403);
  f.store.get(Term).find((row) => idOf(row) === idOf(f.term._id)).isArchived = true;
  await assert.rejects(reopenBuilder(f.draft._id, f.advisor, revisionOf(f), 'Reason'), errorCode('DRAFT_TERM_ARCHIVED'));
});

test('malformed process requests are refused before any work', async (t) => {
  const { f } = await setup(t);
  for (const [params, body] of [[{ draftId: 'bad' }, { expectedRevision: 0 }], [{ draftId: f.draft._id }, {}],
    [{ draftId: f.draft._id }, { expectedRevision: revisionOf(f), status: 'PROCESSED' }]]) {
    assert.equal((await call(processDraftSchedule, { params, body, user: f.advisor })).statusCode, 400);
  }
  assert.equal(draftRow(f).status, 'READY_FOR_STUDENT_REVIEW');
});

test('routes: only Advisors and Coordinators reach process and reopen', () => {
  for (const path of ['/:draftId/process', '/:draftId/reopen']) {
    const layer = builderRoutes.stack.find((row) => row.route?.path === path && row.route.methods.post);
    assert.ok(layer, path);
    const roleCheck = layer.route.stack[1].handle;
    for (const [role, allowed] of [['advisor', true], ['coordinator', true], ['advising_student', false], ['staff', false], ['administrator', false]]) {
      let passed = false;
      roleCheck({ user: { role } }, { status() { return this; }, json() { return this; } }, () => { passed = true; });
      assert.equal(passed, allowed, `${path} ${role}`);
    }
  }
});

test('history entries: a reopening needs a reason and the role must be staff', async () => {
  const base = { draft: id(1), student: id(2), academicTerm: id(3), scheduleRevision: 4,
    performedBy: { user: id(5), fullName: 'A', email: 'a@guc.edu.eg', role: 'advisor' } };
  await new ScheduleActivity({ ...base, action: 'PROCESSED' }).validate();
  await assert.rejects(new ScheduleActivity({ ...base, action: 'REOPENED' }).validate(), /reason/);
  await assert.rejects(new ScheduleActivity({ ...base, action: 'PROCESSED', performedBy: { ...base.performedBy, role: 'administrator' } }).validate());
  await assert.rejects(new ScheduleActivity({ ...base, action: 'DELETED' }).validate());
});

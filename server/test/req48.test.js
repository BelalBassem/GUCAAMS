import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import Draft from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import Term from '../models/termModel.js';
import SlotRequest from '../models/slotChangeRequestModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import Elective from '../models/electiveScheduleModel.js';
import Offering from '../models/courseOfferingModel.js';
import Assignment from '../models/studentScheduleModel.js';
import Declaration from '../models/electiveDeclarationModel.js';
import Notification from '../models/notificationModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import { builderFixture, id, idOf } from './advisingBuilderFixture.js';
import { readBuilderContext, readBuilderState, serializeSelectedMeeting, saveCourseSlots,
  markBuilderReady, getBuilder, processBuilder } from '../controllers/advisingScheduleService.js';
import { approveSlotChangeRequest, rejectSlotChangeRequest } from '../controllers/slotChangeDecisionController.js';
import { createSlotChangeRequest, withdrawSlotChangeRequest, listMySlotChangeRequests } from '../controllers/slotChangeRequestController.js';
import { compareSlots } from '../controllers/slotChangeQueueController.js';
import { readSeatState, seatOccupants } from '../config/advisingSeats.js';
import router from '../routes/slotChangeRequestRoutes.js';

// Run with: node --import ./test/noDatabase.js --test test/req48.test.js
// Transactions/competing operations use the fixture's serialized, rollback-capable sessions.
// These tests do not establish real MongoDB concurrency behavior.
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
async function call(handler, req) { const res = response(); await handler({ params: {}, query: {}, ...req }, res, (error) => { throw error; }); return res; }
const row = (f, Model, key) => f.store.get(Model).find((entry) => idOf(entry) === idOf(key));
const draftOf = (s) => row(s.f, Draft, s.f.draft._id);
const requestOf = (s) => row(s.f, SlotRequest, s.request._id);
const studentOf = (s) => row(s.f, User, s.f.student._id);
const sources = (f) => JSON.stringify([Lecture, Tutorial, Elective, Offering, Assignment, Declaration].map((Model) => f.store.get(Model)));
const approve = (s, body = {}, actor = s.f.advisor) => call(approveSlotChangeRequest, { params: { id: s.request._id },
  user: actor, body: { replacementSlotId: s.replacement.slotId, expectedRevision: draftOf(s)?.revision ?? 2, ...body } });
const reject = (s, body = {}, actor = s.f.advisor) => call(rejectSlotChangeRequest, { params: { id: s.request._id }, user: actor, body });

async function setup(t, { pending = true } = {}) {
  const f = builderFixture(t);
  const { course, offering } = f.addCourse({ hours: [4, 2, 2] });
  f.addMeeting(offering, { day: 'monday', slot: 3, group: 1 });
  f.addMeeting(offering, { day: 'tuesday', slot: 1, group: 2 });
  f.addMeeting(offering, { type: 'TUTORIAL', day: 'tuesday', slot: 2, group: 3 });
  f.addMeeting(offering, { type: 'LAB', day: 'wednesday', slot: 1, group: 4 });
  f.addMeeting(offering, { day: 'wednesday', slot: 4, group: 5 });
  const context = await readBuilderContext(f.draft._id, f.advisor);
  const state = await readBuilderState(context);
  const selected = state.seats.meetings.filter((meeting) => meeting.groupNumber !== 5);
  const original = serializeSelectedMeeting(selected.find((meeting) => meeting.groupNumber === 1));
  const replacement = serializeSelectedMeeting(state.seats.meetings.find((meeting) => meeting.groupNumber === 5));
  await saveCourseSlots(f.draft._id, f.advisor, offering._id, selected.map((meeting) => meeting.slotId), 0);
  await markBuilderReady(f.draft._id, f.advisor, 1);
  const request = new SlotRequest({ _id: id(500), student: f.student._id, advisor: f.advisor._id, academicTerm: f.term._id,
    advisingSchedule: f.draft._id, course: course._id, courseCode: course.code, courseName: course.name,
    componentType: 'LECTURE', currentSlots: [original], submittedAt: new Date(), note: 'Please move this lecture.' }).toObject();
  if (pending) f.store.get(SlotRequest).push(request);
  f.student.pendingRequestTypes = pending ? ['SLOT_CHANGE'] : ['NONE'];
  const notifications = t.mock.method(Notification, 'create', async () => ({}));
  const activities = t.mock.method(ScheduleActivity, 'create', async () => []);
  t.mock.method(SlotRequest, 'create', async ([data], options) => {
    assert.ok(options.session);
    const created = new SlotRequest(data); await created.validate();
    f.store.get(SlotRequest).push(JSON.parse(JSON.stringify(created.toObject())));
    return [created];
  });
  return { f, course, offering, request, original, replacement, notifications, activities };
}

test('#48 approval changes only one student reference and records a server-resolved replacement', async (t) => {
  const s = await setup(t);
  const otherDraft = { ...draftOf(s), _id: id(700), student: id(701) };
  s.f.store.get(Draft).push(otherDraft);
  const beforeOther = JSON.stringify(otherDraft);
  const beforeSources = sources(s.f);
  const before = structuredClone(draftOf(s));
  const beforeCredits = (await getBuilder(s.f.draft._id, s.f.advisor)).creditHours;
  const res = await approve(s, { note: '  Wednesday works.  ' });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.request.status, 'APPROVED');
  assert.equal(res.body.request.response.note, 'Wednesday works.');
  assert.deepEqual(res.body.request.response.decidedBy, { fullName: 'Advisor', role: 'advisor' });
  assert.ok(res.body.request.response.decidedAt);
  assert.equal(res.body.request.response.replacementSlots.length, 1);
  assert.equal(res.body.request.response.replacementSlots[0].slotId, s.replacement.slotId);
  assert.deepEqual(res.body.request.currentSlots.map((slot) => slot.slotId), [s.original.slotId]);
  const after = draftOf(s);
  assert.equal(after.status, 'READY_FOR_STUDENT_REVIEW');
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(after.selectedMeetings, before.selectedMeetings.map((meeting) => meeting.slotId === s.original.slotId
    ? { slotId: s.replacement.slotId, offeringId: meeting.offeringId } : meeting));
  assert.deepEqual(after.mandatoryOfferingIds, before.mandatoryOfferingIds);
  assert.deepEqual(after.nonMandatoryOfferingIds, before.nonMandatoryOfferingIds);
  assert.deepEqual((await getBuilder(s.f.draft._id, s.f.advisor)).creditHours, beforeCredits);
  assert.equal(sources(s.f), beforeSources);
  assert.equal(JSON.stringify(row(s.f, Draft, otherDraft._id)), beforeOther);
  const occupied = seatOccupants(await readSeatState(s.f.term._id));
  assert.equal(occupied.get(s.original.slotId).has(s.f.student._id), false);
  assert.equal(occupied.get(s.replacement.slotId).has(s.f.student._id), true);
  assert.deepEqual(studentOf(s).pendingRequestTypes, ['NONE']);
  // #117: the decision now notifies the student, once, after it is committed.
  assert.equal(s.notifications.mock.calls.length, 1);
  assert.equal(String(s.notifications.mock.calls[0].arguments[0].recipient), String(s.f.student._id));
  assert.equal(s.notifications.mock.calls[0].arguments[0].type, 'SLOT_CHANGE_APPROVED');
  assert.equal(s.activities.mock.calls.length, 0);
  const view = await call(listMySlotChangeRequests, { user: s.f.student });
  assert.equal(view.body.requests[0].response.decidedBy.fullName, 'Advisor');
  assert.equal(view.body.requests[0].response.replacementSlots[0].slotId, s.replacement.slotId);
});

test('#48 current Advisor and Coordinator can decide after the deadline in an inactive non-archived term', async (t) => {
  for (const action of ['approve', 'reject']) await t.test(action, async (st) => {
    const s = await setup(st);
    s.f.term.advisingEnd = '2000-01-01T00:00:00Z'; s.f.term.isActive = false;
    const newer = { ...s.f.advisor, _id: id(90), fullName: 'New Advisor' }; s.f.store.get(User).push(newer);
    s.f.student.assignedAdvisor = newer._id;
    const denied = action === 'approve' ? await approve(s) : await reject(s);
    assert.equal(denied.statusCode, 404);
    const res = action === 'approve' ? await approve(s, {}, newer) : await reject(s, {}, s.f.coordinator);
    assert.equal(res.statusCode, 200);
    assert.equal(idOf(res.body.request.advisor.id), newer._id);
    assert.equal(res.body.request.response.note, '');
  });
});

test('#48 rejection closes stale requests without editing a schedule', async (t) => {
  for (const state of ['missing draft', 'DRAFT', 'PROCESSED', 'missing original']) await t.test(state, async (st) => {
    const s = await setup(st);
    if (state === 'missing draft') s.f.store.set(Draft, []);
    else if (state === 'missing original') draftOf(s).selectedMeetings = [];
    else draftOf(s).status = state;
    const before = JSON.stringify(s.f.store.get(Draft));
    const res = await reject(s, { note: '  Keep the current assignment.  ' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.request.status, 'REJECTED');
    assert.equal(res.body.request.response.note, 'Keep the current assignment.');
    assert.equal(res.body.request.response.replacementSlots, undefined);
    assert.equal(JSON.stringify(s.f.store.get(Draft)), before);
  });
});

test('#48 approval failures preserve the request, schedule and seat occupancy', async (t) => {
  const cases = [
    ['stale revision', () => {}, { expectedRevision: 0 }, 'SCHEDULE_CHANGED'],
    ['missing original', (s) => { draftOf(s).selectedMeetings = draftOf(s).selectedMeetings.filter((row) => row.slotId !== s.original.slotId); }, {}, 'CURRENT_SLOT_CHANGED'],
    ['draft', (s) => { draftOf(s).status = 'DRAFT'; }, {}, 'NOT_IN_REVIEW'],
    ['processed', (s) => { draftOf(s).status = 'PROCESSED'; }, {}, 'NOT_IN_REVIEW'],
    ['inactive student', (s) => { s.f.student.isActive = false; }, {}, 'INVALID_ADVISING_STUDENT'],
    ['another term', (s) => { draftOf(s).academicTerm = s.f.past._id; }, {}, 'REQUEST_SCHEDULE_MISMATCH'],
    ['another student', (s) => { draftOf(s).student = s.f.coordinator._id; }, {}, 'REQUEST_SCHEDULE_MISMATCH', true],
    ['same meeting', (s) => { s.replacement = s.original; }, {}, 'INVALID_REPLACEMENT'],
    ['already selected', (s) => { s.replacement = { slotId: draftOf(s).selectedMeetings[1].slotId }; }, {}, 'INVALID_REPLACEMENT'],
    ['missing replacement', () => {}, { replacementSlotId: 'missing' }, 'INVALID_REPLACEMENT'],
    ['unpublished offering', (s) => { s.offering.publicationStatus = 'draft'; }, {}, 'INVALID_REPLACEMENT'],
    ['unpublished source', (s) => { s.f.store.get(Lecture).find((row) => row.groupNumber === 5).publicationStatus = 'draft'; }, {}, 'INVALID_REPLACEMENT'],
    ['wrong component', (s) => { s.replacement = { slotId: draftOf(s).selectedMeetings[2].slotId }; }, {}, 'INVALID_REPLACEMENT'],
    ['changed course identity', (s) => { requestOf(s).course = id(999); }, {}, 'INVALID_REPLACEMENT'],
    ['other offering', async (s) => {
      const other = s.f.addCourse({ hours: [2, 0, 0] }); s.f.addMeeting(other.offering, { day: 'thursday', slot: 3, group: 9 });
      s.replacement = serializeSelectedMeeting((await readSeatState(s.f.term._id)).meetings.find((meeting) => meeting.groupNumber === 9));
    }, {}, 'INVALID_REPLACEMENT'],
    ['unassigned tutorial', async (s) => {
      s.f.addMeeting(s.offering, { type: 'TUTORIAL', day: 'thursday', slot: 3, group: 9 });
      s.replacement = serializeSelectedMeeting((await readSeatState(s.f.term._id)).meetings.find((meeting) => meeting.groupNumber === 9));
    }, {}, 'INVALID_REPLACEMENT'],
    ['missing draft', (s) => s.f.store.set(Draft, []), {}, 'REQUEST_SCHEDULE_MISMATCH'],
  ];
  for (const [name, change, body, code, coordinator] of cases) await t.test(name, async (st) => {
    const s = await setup(st); await change(s);
    const before = JSON.stringify([draftOf(s), requestOf(s)]);
    const occupied = JSON.stringify([...seatOccupants(await readSeatState(s.f.term._id))].map(([key, people]) => [key, [...people]]));
    const res = await approve(s, body, coordinator ? s.f.coordinator : s.f.advisor);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, code);
    assert.equal(JSON.stringify([draftOf(s), requestOf(s)]), before);
    assert.equal(JSON.stringify([...seatOccupants(await readSeatState(s.f.term._id))].map(([key, people]) => [key, [...people]])), occupied);
  });
});

test('#48 full validation catches retained-meeting clashes, recurrence, academic and capacity issues', async (t) => {
  const cases = [
    ['clash', (s) => s.f.addMeeting(s.offering, { day: 'tuesday', slot: 1, group: 9 }), 'TIMETABLE_CLASH'],
    ['recurrence', (s) => s.f.addMeeting(s.offering, { day: 'thursday', slot: 4, group: 9, pattern: 'oddWeeks' }), 'MISSING_REQUIRED_SLOTS'],
    ['unrelated missing lab', (s) => { draftOf(s).selectedMeetings = draftOf(s).selectedMeetings.filter((meeting) => !meeting.slotId.includes(':LAB:')); }, 'MISSING_REQUIRED_SLOTS'],
    ['full meeting', (s) => { for (let n = 0; n < 20; n++) s.f.store.get(Draft).push({ _id: id(1000 + n), student: id(2000 + n), academicTerm: s.f.term._id, selectedMeetings: [{ slotId: s.replacement.slotId, offeringId: s.offering._id }] }); }, 'CAPACITY_EXCEEDED'],
    ['academic eligibility', (s) => { s.course.prerequisites = [id(989)]; }, 'PREREQUISITE_UNMET'],
    ['credits', (s) => { s.f.student.gpa = 3.8; s.course.lectureHours = 28; }, 'CREDIT_LIMIT_EXCEEDED'],
  ];
  for (const [name, change, issueCode] of cases) await t.test(name, async (st) => {
    const s = await setup(st); change(s);
    if (name === 'clash' || name === 'recurrence') {
      const state = await readSeatState(s.f.term._id);
      s.replacement = serializeSelectedMeeting(state.meetings.find((meeting) => meeting.groupNumber === 9));
    }
    const before = JSON.stringify([draftOf(s), requestOf(s)]);
    const res = await approve(s);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.code, 'SCHEDULE_INVALID');
    assert.ok(res.body.issues.some((issue) => issue.code === issueCode), JSON.stringify(res.body.issues));
    assert.equal(JSON.stringify([draftOf(s), requestOf(s)]), before);
  });
});

test('#48 archived terms refuse both decisions; closed requests cannot be changed', async (t) => {
  for (const action of [approve, reject]) await t.test(action.name, async (st) => {
    const s = await setup(st); s.f.term.isArchived = true;
    assert.equal((await action(s)).body.code, 'DRAFT_TERM_ARCHIVED');
    assert.equal(requestOf(s).status, 'PENDING');
    for (const status of ['APPROVED', 'REJECTED', 'WITHDRAWN']) {
      requestOf(s).status = status;
      const before = JSON.stringify(requestOf(s));
      assert.equal((await action(s)).body.code, 'NOT_PENDING');
      assert.equal(JSON.stringify(requestOf(s)), before);
    }
  });
});

test('#48 legacy ambiguous requests remain rejectable but cannot be approved', async (t) => {
  for (const legacy of ['group', 'multiple']) await t.test(legacy, async (st) => {
    const s = await setup(st);
    if (legacy === 'group') { delete requestOf(s).currentSlots; requestOf(s).currentGroup = { groupId: id(900), groupNumber: 1, meetings: [] }; }
    else requestOf(s).currentSlots.push({ ...s.original, slotId: draftOf(s).selectedMeetings[1].slotId });
    assert.equal((await approve(s)).body.code, 'REQUEST_SLOT_AMBIGUOUS');
    assert.equal((await reject(s)).statusCode, 200);
  });
});

test('#48 pending flags preserve other request types and other pending slot changes', async (t) => {
  for (const other of [false, true]) await t.test(String(other), async (st) => {
    const s = await setup(st); s.f.student.pendingRequestTypes = ['SLOT_CHANGE', 'EXTRA_HOURS'];
    if (other) s.f.store.get(SlotRequest).push({ ...s.request, _id: id(501), academicTerm: s.f.past._id });
    assert.equal((await reject(s)).statusCode, 200);
    assert.deepEqual(studentOf(s).pendingRequestTypes, other ? ['SLOT_CHANGE', 'EXTRA_HOURS'] : ['EXTRA_HOURS']);
  });
});

test('#48 validation rejects malformed payloads and unknown fields before starting a transaction', async (t) => {
  const s = await setup(t); const before = s.f.transactions;
  for (const body of [undefined, {}, { replacementSlotId: s.replacement.slotId }, { expectedRevision: 2 },
    { replacementSlotId: s.replacement.slotId, expectedRevision: -1 },
    { replacementSlotId: s.replacement.slotId, expectedRevision: 2, replacementGroupId: id(1) },
    { replacementSlotId: s.replacement.slotId, expectedRevision: 2, note: 'x'.repeat(501) },
    { replacementSlotId: s.replacement.slotId, expectedRevision: 2, status: 'APPROVED' }]) {
    assert.equal((await call(approveSlotChangeRequest, { params: { id: s.request._id }, user: s.f.advisor, body })).statusCode, 400);
  }
  for (const body of [undefined, { expectedRevision: 2 }, { note: 'x'.repeat(501) }]) {
    assert.equal((await call(rejectSlotChangeRequest, { params: { id: s.request._id }, user: s.f.advisor, body })).statusCode, 400);
  }
  assert.equal((await call(rejectSlotChangeRequest, { params: { id: 'bad' }, body: {}, user: s.f.advisor })).body.code, 'INVALID_ID');
  assert.equal(s.f.transactions, before);
});

test('#48 comparison excludes only the requested meeting and includes the revision', async (t) => {
  const s = await setup(t);
  s.f.addMeeting(s.offering, { day: 'tuesday', slot: 1, group: 9 });
  const state = await readSeatState(s.f.term._id);
  const comparison = compareSlots(s.request, draftOf(s), state);
  assert.equal(comparison.revision, draftOf(s).revision);
  assert.deepEqual(comparison.current.map((meeting) => meeting.slotId), [s.original.slotId]);
  const clashesWithRetainedLecture = comparison.alternatives.find((meeting) => meeting.groupNumber === 9);
  assert.equal(clashesWithRetainedLecture.clashes.length, 1);
  assert.equal(clashesWithRetainedLecture.clashes[0].componentType, 'LECTURE');
  draftOf(s).selectedMeetings = draftOf(s).selectedMeetings.filter((meeting) => meeting.slotId !== s.original.slotId);
  assert.deepEqual(compareSlots(s.request, draftOf(s), state).current, []);
});

test('#48 atomic rollback restores a schedule when persisting the decision or flags fails', async (t) => {
  for (const target of ['DraftSchedule', 'SlotChangeRequest', 'flags']) await t.test(target, async (st) => {
    const s = await setup(st); const before = JSON.stringify([draftOf(s), requestOf(s), studentOf(s)]);
    if (target === 'flags') st.mock.method(User.collection, 'updateOne', async () => { throw new Error('Simulated write failure'); });
    else s.f.failModel = target;
    await assert.rejects(approve(s), /Simulated write failure/);
    assert.equal(JSON.stringify([draftOf(s), requestOf(s), studentOf(s)]), before);
  });
});

test('#48 approval competes with rejection/withdrawal and only one action commits', async (t) => {
  for (const other of ['reject', 'withdraw']) for (const first of ['approval', 'other']) await t.test(`${other}, ${first} first`, async (st) => {
    const s = await setup(st);
    const competing = () => other === 'reject' ? reject(s) : call(withdrawSlotChangeRequest, { params: { id: s.request._id }, user: s.f.student });
    const results = await Promise.all(first === 'approval' ? [approve(s), competing()] : [competing(), approve(s)]);
    assert.deepEqual(results.map((result) => result.statusCode).sort(), [200, 409]);
    const approved = requestOf(s).status === 'APPROVED';
    assert.ok(approved || requestOf(s).status === (other === 'reject' ? 'REJECTED' : 'WITHDRAWN'));
    assert.ok(draftOf(s).selectedMeetings.some((meeting) => meeting.slotId === (approved ? s.replacement.slotId : s.original.slotId)));
    assert.equal(draftOf(s).revision, approved ? 3 : 2);
  });
});

test('#48 decision and withdrawal of different requests use the student lock and clear the final flag', async (t) => {
  const s = await setup(t);
  const other = { ...s.request, _id: id(501), componentType: 'LAB' }; s.f.store.get(SlotRequest).push(other);
  const beforeVersion = studentOf(s).__v ?? 0;
  const results = await Promise.all([reject(s), call(withdrawSlotChangeRequest, { params: { id: other._id }, user: s.f.student })]);
  assert.deepEqual(results.map((result) => result.statusCode), [200, 200]);
  assert.equal(studentOf(s).__v, beforeVersion + 2);
  assert.deepEqual(studentOf(s).pendingRequestTypes, ['NONE']);
});

test('#48 tutorials and labs can each move to one existing meeting without changing lectures', async (t) => {
  for (const type of ['TUTORIAL', 'LAB']) await t.test(type, async (st) => {
    const s = await setup(st);
    s.f.addMeeting(s.offering, { type, day: 'thursday', slot: 3, group: 9 });
    const state = await readSeatState(s.f.term._id);
    const original = state.meetings.find((meeting) => meeting.componentType === type && meeting.groupNumber !== 9);
    requestOf(s).componentType = type; requestOf(s).currentSlots = [serializeSelectedMeeting(original)];
    s.replacement = serializeSelectedMeeting(state.meetings.find((meeting) => meeting.groupNumber === 9));
    const lectures = draftOf(s).selectedMeetings.filter((meeting) => meeting.slotId.includes(':LECTURE:'));
    assert.equal((await approve(s)).statusCode, 200);
    assert.deepEqual(draftOf(s).selectedMeetings.filter((meeting) => meeting.slotId.includes(':LECTURE:')), lectures);
  });
});

test('#48 competing approvals for the final seat have one winner', async (t) => {
  const s = await setup(t);
  const secondStudent = { ...s.f.student, _id: id(801) }; s.f.store.get(User).push(secondStudent);
  const secondDraft = { ...draftOf(s), _id: id(802), student: secondStudent._id }; s.f.store.get(Draft).push(secondDraft);
  const secondRequest = { ...s.request, _id: id(803), student: secondStudent._id, advisingSchedule: secondDraft._id }; s.f.store.get(SlotRequest).push(secondRequest);
  for (let n = 0; n < 19; n++) s.f.store.get(Draft).push({ _id: id(1000 + n), student: id(2000 + n), academicTerm: s.f.term._id,
    selectedMeetings: [{ slotId: s.replacement.slotId, offeringId: s.offering._id }] });
  const results = await Promise.all([approve(s), call(approveSlotChangeRequest, { params: { id: secondRequest._id }, user: s.f.advisor,
    body: { replacementSlotId: s.replacement.slotId, expectedRevision: 2 } })]);
  assert.deepEqual(results.map((result) => result.statusCode).sort(), [200, 409]);
  assert.equal(results.find((result) => result.statusCode === 409).body.code, 'SCHEDULE_INVALID');
  assert.equal(seatOccupants(await readSeatState(s.f.term._id)).get(s.replacement.slotId).size, 20);
});

test('#48 resolving the request permits processing the updated schedule', async (t) => {
  const s = await setup(t);
  await assert.rejects(processBuilder(s.f.draft._id, s.f.advisor, 2), (error) => error.code === 'PROCESSING_BLOCKED');
  assert.equal((await approve(s)).statusCode, 200);
  const result = await processBuilder(s.f.draft._id, s.f.advisor, draftOf(s).revision);
  assert.equal(result.schedule.status, 'PROCESSED');
});

test('#40 exact-meeting submission infers a sole meeting and refuses ambiguous or unassigned targets', async (t) => {
  for (const scenario of ['ambiguous', 'bad target', 'exact', 'single', 'legacy group']) await t.test(scenario, async (st) => {
    const s = await setup(st, { pending: false });
    const body = { courseId: s.course._id, componentType: 'LECTURE' };
    if (scenario === 'bad target') body.currentSlotId = s.replacement.slotId;
    if (scenario === 'exact') body.currentSlotId = s.original.slotId;
    if (scenario === 'single') body.componentType = 'LAB';
    if (scenario === 'legacy group') {
      const { advisingScheduleReader } = await import('../config/slotChangeSchedule.js');
      st.mock.method(advisingScheduleReader, 'read', async () => ({ id: s.f.draft._id, status: 'READY_FOR_STUDENT_REVIEW',
        courses: [{ courseId: s.course._id, components: { LECTURE: { groupId: id(1), groupNumber: 1 } } }] }));
    }
    const res = await call(createSlotChangeRequest, { user: s.f.student, body });
    if (['exact', 'single'].includes(scenario)) {
      assert.equal(res.statusCode, 201);
      assert.equal(res.body.request.currentSlots.length, 1);
      if (scenario === 'exact') assert.equal(res.body.request.currentSlots[0].slotId, s.original.slotId);
      assert.deepEqual(studentOf(s).pendingRequestTypes, ['SLOT_CHANGE']);
    } else {
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.code, scenario === 'ambiguous' ? 'CURRENT_SLOT_REQUIRED' : 'NO_CURRENT_SLOT');
      assert.equal(s.f.store.get(SlotRequest).length, 0);
    }
  });
});

test('#40 transaction rechecks term, visibility and exact meeting before saving', async (t) => {
  for (const change of ['term', 'processing', 'meeting']) await t.test(change, async (st) => {
    const s = await setup(st, { pending: false });
    s.f.onTransaction = () => {
      if (change === 'term') { s.f.term.isActive = false; s.f.past.isActive = true; s.f.past.advisingEnd = '2099-01-01'; }
      if (change === 'processing') draftOf(s).status = 'PROCESSED';
      if (change === 'meeting') draftOf(s).selectedMeetings = [];
    };
    const res = await call(createSlotChangeRequest, { user: s.f.student, body: { courseId: s.course._id, componentType: 'LECTURE', currentSlotId: s.original.slotId } });
    assert.equal(res.statusCode, change === 'meeting' ? 400 : 409);
    assert.equal(s.f.store.get(SlotRequest).length, 0);
  });
});

test('#48 routes enforce authentication, staff roles, live assignment and active accounts', async (t) => {
  for (const path of ['approve', 'reject']) await t.test(path, async (st) => {
    const s = await setup(st); const previous = process.env.JWT_SECRET; process.env.JWT_SECRET = 'req48-test-secret';
    st.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
    const send = (actor, authorization) => new Promise((resolve, rejectPromise) => {
      const token = jwt.sign({ sub: actor._id, ver: actor.tokenVersion }, process.env.JWT_SECRET);
      const res = response(); res.json = function (body) { this.body = body; resolve(this); return this; };
      router.handle({ method: 'POST', url: `/${s.request._id}/${path}`, body: path === 'approve'
        ? { replacementSlotId: s.replacement.slotId, expectedRevision: 2 } : {}, get: () => authorization ?? `Bearer ${token}` }, res,
      (error) => rejectPromise(error ?? new Error('Unhandled slot-change route')));
    });
    assert.equal((await send(s.f.advisor, '')).statusCode, 401);
    assert.equal((await send(s.f.student)).statusCode, 403);
    const other = { ...s.f.advisor, _id: id(92) }; s.f.store.get(User).push(other);
    assert.equal((await send(other)).statusCode, 404);
    row(s.f, User, s.f.advisor._id).isActive = false; assert.equal((await send(s.f.advisor)).statusCode, 403);
    assert.equal((await send(s.f.coordinator)).statusCode, 200);
  });
});

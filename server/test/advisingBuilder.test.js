import test from 'node:test';
import assert from 'node:assert/strict';
import Draft from '../models/draftScheduleModel.js';
import Offering from '../models/courseOfferingModel.js';
import Record from '../models/academicRecordModel.js';
import Approval from '../models/prerequisiteApprovalModel.js';
import Removal from '../models/mandatoryCourseRemovalRequestModel.js';
import Preference from '../models/preferenceModel.js';
import Term from '../models/termModel.js';
import User from '../models/userModel.js';
import Assignment from '../models/studentScheduleModel.js';
import Declaration from '../models/electiveDeclarationModel.js';
import Elective from '../models/electiveScheduleModel.js';
import SlotRequest from '../models/slotChangeRequestModel.js';
import Room from '../models/roomModel.js';
import { builderFixture, id, idOf } from './advisingBuilderFixture.js';
import { readBuilderContext, readBuilderState, validateBuilder, getBuilder, availableSlots, saveCourseSlots,
  markBuilderReady, saveLegacyMandatorySelection } from '../controllers/advisingScheduleService.js';
import { putDraftCourseSlots, readyDraftSchedule, findDraftSchedule } from '../controllers/advisingScheduleController.js';
import { createMandatoryCourseRemovalRequest } from '../controllers/draftScheduleController.js';
import { decideMandatoryCourseRemovalRequest, getMandatoryCourseRemovalRequest, listDraftMandatoryRemovalRequests } from '../controllers/mandatoryCourseRemovalRequestController.js';
import { readSeatState, seatOccupants, capacityIssues, assertNormalSeatCapacity, assertNoDraftTemplateReferences } from '../config/advisingSeats.js';
import { hasPriorAttendance, priorAcademicRecords, isMandatory } from '../config/advisingEligibility.js';
import { advisingScheduleReader } from '../config/slotChangeSchedule.js';
import { getStudentSchedule, getMyRegisteredCourses } from '../controllers/scheduleController.js';
import { expectedTermName } from '../config/studentCurriculum.js';
import { createSlotChangeRequest } from '../controllers/slotChangeRequestController.js';
import Notification from '../models/notificationModel.js';
import jwt from 'jsonwebtoken';
import builderRoutes from '../routes/draftScheduleRoutes.js';
import { listMandatoryCourseRemovalRequests } from '../controllers/mandatoryCourseRemovalRequestController.js';
import { addSessionCapacities } from '../controllers/courseOfferingScheduleController.js';

const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
async function call(handler, req) { const res = response(); await handler({ params: {}, ...req }, res, (error) => { throw error; }); return res; }
async function stateOf(f, actor = f.advisor) {
  const context = await readBuilderContext(f.draft._id, actor); return { context, state: await readBuilderState(context) };
}
async function slotsOf(f, offering) {
  const { context, state } = await stateOf(f); return availableSlots(context, state, idOf(offering)).slots.map((row) => row.slotId);
}
async function save(f, offering, slots, actor = f.advisor, draftId = f.draft._id) {
  const revision = f.store.get(Draft).find((row) => idOf(row) === idOf(draftId)).revision ?? 0;
  return saveCourseSlots(draftId, actor, idOf(offering), slots, revision);
}
function fill(f, offering, course, start = 0) {
  const days = ['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday']; let at = start;
  for (const [type, field] of Object.entries({ LECTURE: 'lectureHours', TUTORIAL: 'tutorialHours', LAB: 'labHours' })) {
    for (let n = 0; n < Math.floor(course[field] / 2) + course[field] % 2; n++) {
      f.addMeeting(offering, { type, day: days[Math.floor(at / 5)], slot: at % 5 + 1,
        pattern: n >= Math.floor(course[field] / 2) ? 'oddWeeks' : 'everyWeek', group: at + 1 }); at++;
    }
  }
  return at;
}
const errorCode = (code) => (error) => error.status === 409 && error.code === code;

test('course options include failed/untaken same-parity backlog and only current-semester optional courses', async (t) => {
  const f = builderFixture(t);
  const failed = f.addCourse({ semester: 2 }); f.record(failed.course, 'F');
  const never = f.addCourse({ semester: 4 });
  const passed = f.addCourse({ semester: 4 }); f.record(passed.course, 'D');
  const opposite = f.addCourse({ semester: 5 });
  const current = f.addCourse({ semester: 6 });
  f.addCourse({ semester: 8 }); f.addCourse({ semester: 4, published: false });
  const removed = f.addCourse({ semester: 2 });
  f.store.get(Removal).push({ draft: f.draft._id, student: f.student._id, academicTerm: f.term._id, course: removed.course._id, status: 'APPROVED' });
  const { state } = await stateOf(f);
  assert.deepEqual(state.options.mandatory.map((row) => row.offeringId), [failed.offering._id, never.offering._id]);
  assert.equal(state.options.mandatory.find((row) => row.courseId === failed.course._id).mandatoryExemptForTerm, false);
  assert.deepEqual(state.options.nonMandatory.map((row) => row.offeringId), [current.offering._id]);
  assert.ok(!state.options.mandatory.some((row) => row.offeringId === opposite.offering._id));
  assert.equal(state.seats.meetings.length, 0, 'missing generated slots must not hide eligible courses');
});

test('valid previous failed attendance permits repeating a prerequisite and selecting its dependent', async (t) => {
  const f = builderFixture(t); const pre = f.addCourse({ semester: 4 }); f.record(pre.course, 'F');
  const next = f.addCourse({ semester: 6, prerequisites: [pre.course._id] });
  fill(f, pre.offering, pre.course); fill(f, next.offering, next.course, 3);
  await save(f, pre.offering, await slotsOf(f, pre.offering));
  const result = await save(f, next.offering, await slotsOf(f, next.offering));
  assert.equal(result.creditHours.selected, 12);
  assert.equal(result.validation.valid, true);
  assert.equal(f.store.get(Record)[0].grade, 'F');
});

for (const grade of [null, 'ABS', 'FA', 'FC']) test(`prerequisite attendance is not established by ${grade ?? 'no enrollment'}`, async (t) => {
  const f = builderFixture(t); const pre = f.addCourse({ semester: 4 }); if (grade) f.record(pre.course, grade);
  const dependent = f.addCourse({ prerequisites: [pre.course._id] }); fill(f, dependent.offering, dependent.course);
  const { state } = await stateOf(f);
  assert.ok(!state.options.nonMandatory.some((row) => row.offeringId === dependent.offering._id));
  await assert.rejects(save(f, dependent.offering, await slotsOf(f, dependent.offering)), errorCode('COURSE_INELIGIBLE'));
});

test('an instructor exemption allows a dependent, but first-time simultaneous selection does not', async (t) => {
  const f = builderFixture(t); const pre = f.addCourse({ semester: 4 }); const dependent = f.addCourse({ prerequisites: [pre.course._id] });
  fill(f, pre.offering, pre.course); fill(f, dependent.offering, dependent.course, 3);
  await save(f, pre.offering, await slotsOf(f, pre.offering));
  await assert.rejects(save(f, dependent.offering, await slotsOf(f, dependent.offering)), errorCode('COURSE_INELIGIBLE'));
  f.store.get(Approval).push({ student: f.student._id, course: dependent.course._id, prerequisite: pre.course._id,
    term: f.term._id, basis: 'INSTRUCTOR_EXEMPTION', isActive: true });
  assert.equal((await save(f, dependent.offering, await slotsOf(f, dependent.offering))).creditHours.selected, 12);
});

test('attendance uses original assessment evidence and excludes later makeup results from earlier terms', () => {
  assert.equal(hasPriorAttendance({ grade: 'D', assessmentHistory: [{ attemptNumber: 0, grade: 'ABS' }, { attemptNumber: 1, grade: 'D' }] }), false);
  assert.equal(hasPriorAttendance({ grade: 'FA', assessmentHistory: [{ attemptNumber: 0, grade: 'F' }] }), true);
  const earlier = { termStart: '2025-09-01', termEnd: '2026-01-01' }; const later = { termStart: '2027-09-01', termEnd: '2028-01-01' };
  const [row] = priorAcademicRecords([{ status: 'completed', term: earlier, grade: 'D', assessmentHistory: [
    { attemptNumber: 0, grade: 'F', term: earlier }, { attemptNumber: 1, grade: 'D', term: later }] }], Date.parse('2027-01-01'));
  assert.equal(row.grade, 'F'); assert.equal(row.assessmentHistory.length, 1);
});

test('individual meetings mix groups; first meeting counts full credit and last removal releases course', async (t) => {
  const f = builderFixture(t); const { offering, course } = f.addCourse({ hours: [4, 2, 2] });
  fill(f, offering, course);
  const slots = await slotsOf(f, offering);
  let result = await save(f, offering, slots.slice(0, 1));
  assert.equal(result.creditHours.selected, 8); assert.equal(result.validation.valid, false);
  result = await save(f, offering, slots);
  assert.equal(result.validation.valid, true);
  assert.equal(new Set(result.schedule.courses[0].slots.map((row) => row.groupNumber)).size, 4);
  const timestamp = result.schedule.updatedAt; const revision = result.schedule.revision;
  result = await save(f, offering, slots);
  assert.equal(result.unchanged, true); assert.equal(result.schedule.updatedAt, timestamp); assert.equal(result.schedule.revision, revision);
  result = await save(f, offering, slots.slice(1)); assert.equal(result.creditHours.selected, 8);
  result = await save(f, offering, []); assert.equal(result.creditHours.selected, 0); assert.equal(result.schedule.courses.length, 0);
  assert.ok([...seatOccupants(await readSeatState(f.term._id)).values()].every((row) => row.size === 0));
  assert.deepEqual([...new Set(f.writes)], ['DraftSchedule'], 'builder does not write registrations, preferences, users or payments');
});

test('weekly and alternate recurrence are checked; excess meetings and week-overlapping clashes are refused', async (t) => {
  const f = builderFixture(t); const first = f.addCourse({ hours: [1, 0, 0] }); const second = f.addCourse({ hours: [1, 0, 0] });
  f.addMeeting(first.offering, { pattern: 'oddWeeks', group: 1 });
  f.addMeeting(second.offering, { pattern: 'evenWeeks', group: 2 });
  await save(f, first.offering, await slotsOf(f, first.offering));
  assert.equal((await save(f, second.offering, await slotsOf(f, second.offering))).validation.valid, true);
  f.addMeeting(second.offering, { pattern: 'oddWeeks', group: 3 });
  await assert.rejects(save(f, second.offering, (await slotsOf(f, second.offering)).slice(-1)), errorCode('TIMETABLE_CLASH'));
  await assert.rejects(save(f, second.offering, await slotsOf(f, second.offering)), errorCode('EXCESS_COMPONENT_SLOTS'));
});

test('a fitting mandatory course blocks sharing even when optional courses fill the allowance', async (t) => {
  const f = builderFixture(t); const required = f.addCourse({ semester: 4, hours: [6, 6, 6] });
  const omitted = f.addCourse({ semester: 2 }); const optional = f.addCourse({ hours: [4, 4, 4] });
  const at = fill(f, required.offering, required.course); fill(f, optional.offering, optional.course, at);
  await save(f, required.offering, await slotsOf(f, required.offering));
  const result = await save(f, optional.offering, await slotsOf(f, optional.offering));
  assert.equal(result.creditHours.selected, 30);
  assert.ok(result.validation.issues.some((row) => row.code === 'MISSING_MANDATORY_COURSE' && row.offeringId === omitted.offering._id));
  await assert.rejects(markBuilderReady(f.draft._id, f.advisor, result.schedule.revision), errorCode('SCHEDULE_INVALID'));
});

test('mandatory omissions that cannot fit are warnings and do not prevent sharing', async (t) => {
  const f = builderFixture(t); const selected = f.addCourse({ semester: 2, hours: [6, 6, 6] });
  f.addCourse({ semester: 4, hours: [6, 6, 6] }); fill(f, selected.offering, selected.course);
  const saved = await save(f, selected.offering, await slotsOf(f, selected.offering));
  assert.ok(saved.validation.issues.some((row) => row.code === 'MANDATORY_OVER_ALLOWANCE' && row.severity === 'WARNING'));
  const result = await markBuilderReady(f.draft._id, f.advisor, saved.schedule.revision);
  assert.equal(result.schedule.status, 'READY_FOR_STUDENT_REVIEW');
});

test('semester-13 standard/probation allowances and the exact GPA boundary are used without invented early-semester defaults', async (t) => {
  const f = builderFixture(t); f.draft.semesterNumber = 13;
  assert.equal((await getBuilder(f.draft._id, f.advisor)).creditHours.allowed, 24);
  f.student.gpa = 3.699999; assert.equal((await getBuilder(f.draft._id, f.advisor)).creditHours.allowed, 24);
  f.student.gpa = 3.7; assert.equal((await getBuilder(f.draft._id, f.advisor)).creditHours.allowed, 18);
  f.draft.semesterNumber = 1; const { context, state } = await stateOf(f);
  assert.equal(validateBuilder(context, state).creditHours.allowed, null);
  assert.ok(validateBuilder(context, state).issues.some((row) => row.code === 'CREDIT_ALLOWANCE_UNCONFIGURED'));
});

test('above-allowance selections fail without saving or activating extra hours', async (t) => {
  const f = builderFixture(t); f.student.gpa = 3.7;
  const first = f.addCourse({ hours: [6, 6, 6] }); const second = f.addCourse();
  const at = fill(f, first.offering, first.course); fill(f, second.offering, second.course, at);
  await save(f, first.offering, await slotsOf(f, first.offering));
  const before = JSON.stringify(f.store.get(Draft));
  await assert.rejects(save(f, second.offering, await slotsOf(f, second.offering)), errorCode('CREDIT_LIMIT_EXCEEDED'));
  assert.equal(JSON.stringify(f.store.get(Draft)), before);
  assert.equal((await getBuilder(f.draft._id, f.advisor)).creditHours.extra, 0);
});

test('drafts are hidden, Ready is visible/read-only, and Advisor edits keep it visible and Ready', async (t) => {
  const f = builderFixture(t); const { course, offering } = f.addCourse(); fill(f, offering, course);
  const req = { params: { studentId: f.student._id }, user: f.student };
  assert.equal((await call(getStudentSchedule, req)).statusCode, 404);
  assert.deepEqual((await advisingScheduleReader.read(f.student._id, f.term._id)).courses, []);
  const saved = await save(f, offering, await slotsOf(f, offering));
  await markBuilderReady(f.draft._id, f.coordinator, saved.schedule.revision);
  let view = await call(getStudentSchedule, req); assert.equal(view.statusCode, 200); assert.equal(view.body.timetable.length, 1);
  assert.equal((await call(getMyRegisteredCourses, { user: f.student })).body.totalCreditHours, 6);
  const result = await save(f, offering, (await slotsOf(f, offering)).slice(0, 1));
  assert.equal(result.schedule.status, 'READY_FOR_STUDENT_REVIEW'); assert.equal(result.validation.valid, false);
  view = await call(getStudentSchedule, req); assert.equal(view.statusCode, 200);
  assert.equal((await advisingScheduleReader.read(f.student._id, f.term._id)).courses[0].components.LECTURE.slots.length, 1);
});

test('drafts resume exact term preferences, optional absence does not block, and active-term lookup returns null when absent', async (t) => {
  const f = builderFixture(t);
  assert.equal((await getBuilder(f.draft._id, f.advisor)).preferences, null);
  f.store.get(Preference).push({ student: f.student._id, term: f.past._id, preferences: { note: 'Old' } },
    { student: f.student._id, term: f.term._id, preferences: { note: 'Current' } });
  assert.equal((await getBuilder(f.draft._id, f.advisor)).preferences.note, 'Current');
  f.store.set(Draft, []);
  assert.deepEqual((await call(findDraftSchedule, { query: { studentId: f.student._id }, user: f.advisor })).body, { schedule: null });
});

test('Coordinator access works, other Advisors/roles and unsuitable students are refused', async (t) => {
  const f = builderFixture(t);
  assert.equal((await getBuilder(f.draft._id, f.coordinator)).schedule.student, f.student._id);
  await assert.rejects(getBuilder(f.draft._id, { _id: id(99), role: 'advisor' }), (error) => error.status === 403);
  await assert.rejects(getBuilder(f.draft._id, f.student), (error) => error.status === 403);
  f.student.isActive = false; await assert.rejects(getBuilder(f.draft._id, f.coordinator), errorCode('INVALID_ADVISING_STUDENT'));
});

test('editing/sharing ignores the creation deadline, rejects archived terms, and checks stale revisions', async (t) => {
  const f = builderFixture(t); f.term.advisingEnd = '2000-01-01'; f.term.isActive = false;
  const { offering, course } = f.addCourse(); fill(f, offering, course);
  const saved = await save(f, offering, await slotsOf(f, offering));
  await assert.rejects(saveCourseSlots(f.draft._id, f.advisor, offering._id, [], 0), errorCode('SCHEDULE_CHANGED'));
  await markBuilderReady(f.draft._id, f.advisor, saved.schedule.revision);
  f.term.isArchived = true; // Resolve live store after transactions, not a possibly restored object.
  f.store.get(Term).find((row) => idOf(row) === f.term._id).isArchived = true;
  await assert.rejects(save(f, offering, []), errorCode('DRAFT_TERM_ARCHIVED'));
});

test('legacy choices stay incomplete without inventing seats; course-only additions are refused and removal works', async (t) => {
  const f = builderFixture(t); const old = f.addCourse({ semester: 4 });
  f.draft.mandatoryOfferingIds = [old.offering._id];
  const view = await getBuilder(f.draft._id, f.advisor);
  assert.equal(view.creditHours.selected, 6); assert.equal(view.schedule.courses[0].slots.length, 0); assert.equal(view.schedule.revision, 0);
  await assert.rejects(saveLegacyMandatorySelection(f.draft._id, f.advisor, [old.offering._id, id(88)], 0), errorCode('SLOT_SELECTION_REQUIRED'));
  assert.equal((await saveLegacyMandatorySelection(f.draft._id, f.advisor, [], 0)).creditHours.selected, 0);
});

test('malformed slot payloads, unknown fields and invalid IDs are rejected before mutation', async (t) => {
  const f = builderFixture(t); const params = { draftId: f.draft._id, offeringId: id(1000) };
  for (const body of [{ slotIds: [], expectedRevision: 0, allowed: 34 }, { slotIds: ['same', 'same'], expectedRevision: 0 },
    { slotIds: [] }, { slotIds: [], expectedRevision: -1 }, []]) {
    assert.equal((await call(putDraftCourseSlots, { params, user: f.advisor, body })).statusCode, 400);
  }
  assert.equal((await call(putDraftCourseSlots, { params: { ...params, draftId: 'invalid' }, body: { slotIds: [], expectedRevision: 0 }, user: f.advisor })).statusCode, 400);
  assert.equal((await call(readyDraftSchedule, { params, body: { status: 'PROCESSED', expectedRevision: 0 }, user: f.advisor })).statusCode, 400);
  assert.equal(f.writes.length, 0);
});

test('slot references cannot borrow another offering or select unpublished templates', async (t) => {
  const f = builderFixture(t); const first = f.addCourse(); const second = f.addCourse();
  fill(f, first.offering, first.course); fill(f, second.offering, second.course, 3);
  await assert.rejects(save(f, first.offering, await slotsOf(f, second.offering)), errorCode('SLOT_UNAVAILABLE'));
  const slots = await slotsOf(f, first.offering);
  const state = await readSeatState(f.term._id); const templateId = state.meetings.find((row) => row.slotId === slots[0]).sourceTemplateId;
  const Lecture = (await import('../models/lectureScheduleTemplateModel.js')).default;
  f.store.get(Lecture).find((row) => idOf(row) === templateId).publicationStatus = 'draft';
  await assert.rejects(save(f, first.offering, slots), errorCode('SLOT_UNAVAILABLE'));
});

test('competing final-seat requests have one winner and unchanged retries do not reserve twice', async (t) => {
  const f = builderFixture(t); const { offering, course } = f.addCourse({ hours: [2, 0, 0] }); fill(f, offering, course);
  const [slotId] = await slotsOf(f, offering);
  const meeting = (await readSeatState(f.term._id)).meetings[0];
  for (let n = 0; n < 16; n++) f.store.get(Assignment).push({ _id: id(5000 + n), academicTerm: f.term._id,
    major: f.major._id, semesterNumber: 6, groupNumber: meeting.groupNumber, tutorialNumber: 1, student: id(6000 + n) });
  for (let n = 0; n < 3; n++) f.store.get(Draft).push({ ...f.draft, _id: id(7000 + n), student: id(7100 + n), selectedMeetings: [{ slotId, offeringId: offering._id }] });
  const other = { ...f.student, _id: id(80) }; f.store.get(User).push(other);
  const otherDraft = { ...f.draft, _id: id(81), student: other._id }; f.store.get(Draft).push(otherDraft);
  const outcomes = await Promise.allSettled([saveCourseSlots(f.draft._id, f.advisor, offering._id, [slotId], 0),
    saveCourseSlots(otherDraft._id, f.advisor, offering._id, [slotId], 0)]);
  assert.equal(outcomes.filter((row) => row.status === 'fulfilled').length, 1);
  assert.equal(outcomes.find((row) => row.status === 'rejected').reason.code, 'CAPACITY_EXCEEDED');
  assert.equal(seatOccupants(await readSeatState(f.term._id)).get(slotId).size, 20);
  assert.equal((await save(f, offering, [slotId])).unchanged, true);
});

test('failed multi-meeting replacement retains old seats and source template references are protected', async (t) => {
  const f = builderFixture(t); const { offering, course } = f.addCourse({ hours: [2, 0, 0] }); fill(f, offering, course);
  const oldSlots = await slotsOf(f, offering); await save(f, offering, oldSlots);
  f.addMeeting(offering, { day: 'tuesday', slot: 2, group: 9 });
  const newSlot = (await slotsOf(f, offering)).find((slot) => !oldSlots.includes(slot));
  for (let n = 0; n < 20; n++) f.store.get(Draft).push({ ...f.draft, _id: id(10000 + n), student: id(11000 + n),
    selectedMeetings: [{ slotId: newSlot, offeringId: offering._id }] });
  const before = JSON.stringify(f.store.get(Draft));
  await assert.rejects(save(f, offering, [newSlot]), errorCode('CAPACITY_EXCEEDED'));
  assert.equal(JSON.stringify(f.store.get(Draft)), before);
  const state = await readSeatState(f.term._id);
  const source = state.meetings.find((row) => row.slotId === oldSlots[0]).sourceTemplateId;
  await assert.rejects(assertNoDraftTemplateReferences(f.term._id, [source], null), errorCode('ADVISING_SCHEDULE_REFERENCED'));
});

test('capacity counts each student once across retained assignments and drafts, including inactive accounts', async (t) => {
  const f = builderFixture(t); const { offering, course } = f.addCourse({ hours: [2, 0, 0] }); fill(f, offering, course);
  await save(f, offering, await slotsOf(f, offering));
  f.store.get(Assignment).push({ _id: id(50), academicTerm: f.term._id, major: f.major._id, semesterNumber: 6,
    groupNumber: 1, tutorialNumber: 1, student: f.student._id });
  f.student.isActive = false;
  const state = await readSeatState(f.term._id);
  assert.equal([...seatOccupants(state).values()][0].size, 1);
});

test('normal assignment/swap projections see advising seats; changed electives are counted by actual declaration', async (t) => {
  const f = builderFixture(t); const { offering, course } = f.addCourse({ hours: [2, 0, 0] }); fill(f, offering, course);
  const [slotId] = await slotsOf(f, offering);
  for (let n = 0; n < 20; n++) f.store.get(Draft).push({ ...f.draft, _id: id(12000 + n), student: id(13000 + n), selectedMeetings: [{ slotId, offeringId: offering._id }] });
  f.store.get(Assignment).push({ _id: id(90), academicTerm: f.term._id, major: f.major._id, semesterNumber: 6,
    groupNumber: 1, tutorialNumber: 1, student: id(91) });
  await assert.rejects(assertNormalSeatCapacity(f.term._id, null), errorCode('CAPACITY_EXCEEDED'));
  const state = await readSeatState(f.term._id);
  assert.equal(capacityIssues(state, { assignments: [{ ...f.store.get(Assignment)[0], groupNumber: 2 }] }).length, 0);
});

test('approved term exemption hides the course, blocks selection and releases meetings and seats', async (t) => {
  const f = builderFixture(t); const { offering, course } = f.addCourse({ semester: 4 }); f.record(course, 'F'); fill(f, offering, course);
  const previousSlots = await slotsOf(f, offering);
  await save(f, offering, previousSlots);
  const submitted = await call(createMandatoryCourseRemovalRequest, { params: { draftId: f.draft._id }, user: f.advisor,
    body: { courseId: course._id, reason: 'Request deferral because the timetable cannot fit.' } });
  assert.equal(submitted.statusCode, 201);
  const request = f.store.get(Removal)[0];
  const decided = await call(decideMandatoryCourseRemovalRequest('APPROVED'), { params: { id: request._id }, user: f.coordinator, body: { note: 'Approved for this term.' } });
  assert.equal(decided.statusCode, 200);
  assert.equal(decided.body.request.academicEvidence.firstMakeupEntitlement, true);
  const saved = await getBuilder(f.draft._id, f.advisor);
  assert.equal(saved.schedule.courses.length, 0); assert.equal(saved.creditHours.selected, 0);
  const { context, state } = await stateOf(f);
  assert.ok(![...state.options.mandatory, ...state.options.nonMandatory, ...state.options.elective].some((row) => row.courseId === course._id));
  assert.equal(isMandatory(course, context, state.academic), true);
  assert.deepEqual(availableSlots(context, state, offering._id), { offeringId: offering._id, eligible: false, slots: [] });
  assert.ok([...seatOccupants(await readSeatState(f.term._id)).values()].every((row) => row.size === 0));
  const before = JSON.stringify(f.store.get(Draft));
  await assert.rejects(save(f, offering, previousSlots), errorCode('COURSE_INELIGIBLE'));
  assert.equal(JSON.stringify(f.store.get(Draft)), before);
  assert.equal(f.store.get(Record)[0].grade, 'F');
  const duplicate = await call(createMandatoryCourseRemovalRequest, { params: { draftId: f.draft._id }, user: f.advisor,
    body: { courseId: course._id, reason: 'Another exception' } });
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.body.code, 'MANDATORY_EXEMPTION_ALREADY_APPROVED');
  const repeated = await call(decideMandatoryCourseRemovalRequest('REJECTED'), { params: { id: request._id }, user: f.coordinator, body: { note: 'Too late.' } });
  assert.equal(repeated.statusCode, 409);
});

test('only approval permits omission for the requested term; the obligation returns in subsequent terms', async (t) => {
  const f = builderFixture(t); const mandatory = f.addCourse({ semester: 4 });
  const optional = f.addCourse(); fill(f, optional.offering, optional.course);
  await save(f, optional.offering, await slotsOf(f, optional.offering));
  const submit = () => call(createMandatoryCourseRemovalRequest, { params: { draftId: f.draft._id }, user: f.advisor,
    body: { courseId: mandatory.course._id, reason: 'Omit this course this term.' } });
  const missing = async () => (await getBuilder(f.draft._id, f.advisor)).validation.issues
    .some((row) => row.code === 'MISSING_MANDATORY_COURSE' && row.courseId === mandatory.course._id);
  assert.equal(await missing(), true);
  await submit();
  assert.equal(await missing(), true, 'a pending request does not exempt mandatory coverage');
  assert.ok((await stateOf(f)).state.options.mandatory.some((row) => row.courseId === mandatory.course._id));
  let request = f.store.get(Removal).at(-1);
  await call(decideMandatoryCourseRemovalRequest('REJECTED'), { params: { id: request._id }, user: f.coordinator, body: { note: 'Keep it.' } });
  assert.equal(await missing(), true, 'rejection retains mandatory coverage');
  assert.ok((await stateOf(f)).state.options.mandatory.some((row) => row.courseId === mandatory.course._id));
  await submit(); request = f.store.get(Removal).at(-1);
  await call(decideMandatoryCourseRemovalRequest('APPROVED'), { params: { id: request._id }, user: f.coordinator, body: { note: 'This term only.' } });
  assert.equal(await missing(), false);
  assert.ok(!(await stateOf(f)).state.options.mandatory.some((row) => row.courseId === mandatory.course._id));
  const saved = await getBuilder(f.draft._id, f.advisor);
  assert.equal(saved.validation.valid, true);
  await markBuilderReady(f.draft._id, f.advisor, saved.schedule.revision);

  const nextTerm = { ...f.term, _id: id(21000), name: 'Winter 2027', termStart: '2027-09-01', termEnd: '2028-01-31' };
  const nextDraft = { ...f.draft, _id: id(21001), semesterNumber: 7, academicTerm: nextTerm._id };
  f.store.get(Term).push(nextTerm); f.store.get(Draft).push(nextDraft);
  let next = await readBuilderContext(nextDraft._id, f.advisor);
  let nextState = await readBuilderState(next);
  assert.equal(isMandatory(mandatory.course, next, nextState.academic), true);
  assert.equal(nextState.academic.mandatoryExemptions.has(mandatory.course._id), false);

  // Normal parity/publication rules still apply: coverage resumes in the next
  // term with a matching published offering; the old approval cannot waive it.
  const offeredTerm = { ...f.term, _id: id(21002), name: 'Spring 2028', termStart: '2028-02-01', termEnd: '2028-06-30' };
  const offeredDraft = { ...nextDraft, _id: id(21003), semesterNumber: 8, academicTerm: offeredTerm._id };
  f.store.get(Term).push(offeredTerm); f.store.get(Draft).push(offeredDraft);
  f.store.get(Offering).push({ ...mandatory.offering, _id: id(21004), term: offeredTerm._id });
  next = await readBuilderContext(offeredDraft._id, f.advisor); nextState = await readBuilderState(next);
  assert.equal(nextState.options.mandatory[0].courseId, mandatory.course._id);
  assert.equal(nextState.options.mandatory[0].mandatoryExemptForTerm, false);
  assert.equal(availableSlots(next, nextState, id(21004)).eligible, true);
  assert.ok(validateBuilder(next, nextState).issues.some((row) => row.code === 'MISSING_MANDATORY_COURSE' && row.courseId === mandatory.course._id));
});

test('approved term exemption blocks retaining stale slots but allows clearing them', async (t) => {
  const f = builderFixture(t); const exempt = f.addCourse({ semester: 2 }); fill(f, exempt.offering, exempt.course);
  const previousSlots = await slotsOf(f, exempt.offering);
  await save(f, exempt.offering, previousSlots);
  f.store.get(Removal).push({ draft: f.draft._id, student: f.student._id, academicTerm: f.term._id, course: exempt.course._id, status: 'APPROVED' });
  await assert.rejects(save(f, exempt.offering, previousSlots), errorCode('COURSE_INELIGIBLE'));
  await assert.rejects(save(f, exempt.offering, previousSlots.slice(0, 1)), errorCode('COURSE_INELIGIBLE'));
  const saved = await save(f, exempt.offering, []);
  assert.equal(saved.schedule.courses.length, 0);
  assert.equal(saved.creditHours.selected, 0);
});

test('a request snapshot can preserve individually mixed meetings while legacy group history remains valid', async (t) => {
  const f = builderFixture(t); const { course, offering } = f.addCourse({ hours: [4, 0, 0] }); fill(f, offering, course);
  const saved = await save(f, offering, await slotsOf(f, offering));
  await markBuilderReady(f.draft._id, f.advisor, saved.schedule.revision);
  const [selected] = (await advisingScheduleReader.read(f.student._id, f.term._id)).courses;
  const request = new SlotRequest({ student: f.student._id, advisor: f.advisor._id, academicTerm: f.term._id,
    advisingSchedule: f.draft._id, course: course._id, courseCode: course.code, courseName: course.name, componentType: 'LECTURE',
    currentSlots: selected.components.LECTURE.slots, submittedAt: new Date() });
  await request.validate();
  assert.equal(request.currentGroup, undefined); assert.equal(request.currentSlots.length, 2);
  assert.notEqual(request.currentSlots[0].groupNumber, request.currentSlots[1].groupNumber);
});

test('invalid saved selections can be cleaned up even after publication/credit eligibility changes', async (t) => {
  const f = builderFixture(t); const { course, offering } = f.addCourse(); fill(f, offering, course);
  await save(f, offering, await slotsOf(f, offering));
  f.store.get(Offering).find((row) => idOf(row) === offering._id).publicationStatus = 'draft';
  let { context, state } = await stateOf(f);
  assert.ok(validateBuilder(context, state).issues.some((row) => row.code === 'OFFERING_UNPUBLISHED'));
  const result = await save(f, offering, []); assert.equal(result.schedule.courses.length, 0);
});

function electiveSetup(f) {
  f.student.currentSemester = 13; f.student.studentId = '58-1234'; f.draft.semesterNumber = 13;
  f.term.name = 'Winter 2030'; f.term.termStart = '2030-09-01T00:00:00Z';
  for (const [n, semester] of [9, 10].entries()) {
    const origin = { _id: id(14000 + n), name: expectedTermName(f.student, semester), termStart: `${2026 + n}-01-01`, termEnd: `${2026 + n}-06-01` };
    f.store.get(Term).push(origin, { _id: id(14010 + n), name: `Summer Makeup ${2027 + n}`,
      termStart: `${2027 + n}-07-01`, termEnd: `${2027 + n}-08-01`, makeupAttemptNumber: 2, makeupForTerms: [origin._id] });
  }
  const failed = f.addCourse({ type: 'ELECTIVE', semester: 9, hours: [2, 2, 0] }); f.record(failed.course, 'F');
  const substitute = f.addCourse({ type: 'ELECTIVE', semester: 9, hours: [2, 2, 0] });
  const second = f.addCourse({ type: 'ELECTIVE', semester: 9, hours: [2, 2, 0] }); second.offering.electiveBlock = 2;
  const passed = f.addCourse({ type: 'ELECTIVE', semester: 9, hours: [2, 2, 0] }); f.record(passed.course, 'D'); passed.course.isArchived = true;
  const otherPass = f.addCourse({ type: 'ELECTIVE', semester: 9, hours: [2, 2, 0] }); f.record(otherPass.course, 'A');
  const source = { _id: id(14500), academicTerm: f.term._id, major: f.major._id, semesterNumber: 13,
    groupNumber: 1, tutorialNumber: 1, publicationStatus: 'published', blocks: [
      { blockNumber: 1, lecture: { day: 'monday', slot: 1 }, tutorial: { day: 'tuesday', slot: 1 },
        options: [failed, substitute].map(({ offering }) => ({ courseOffering: offering._id,
          lecture: { room: id(15001), instructorId: id(15101) }, tutorial: { room: id(15002), instructorId: id(15102) } })) },
      { blockNumber: 2, lecture: { day: 'monday', slot: 2 }, tutorial: { day: 'tuesday', slot: 2 },
        options: [{ courseOffering: second.offering._id, lecture: { room: id(15003), instructorId: id(15103) }, tutorial: { room: id(15004), instructorId: id(15104) } }] },
    ] };
  f.store.get(Room).push(...[1, 2, 3, 4].map((number) => ({ _id: id(15000 + number),
    roomType: number % 2 ? 'LECTURE' : 'TUTORIAL', roomLocation: `Elective room ${number}` })));
  f.store.get(Elective).push(source); return { failed, substitute, second, passed, otherPass, source };
}

test('overdue elective quotas accept substitutions, count archived passes, and keep later-semester term limits', async (t) => {
  const f = builderFixture(t); const { failed, substitute, second, passed, otherPass } = electiveSetup(f);
  let { context, state } = await stateOf(f);
  assert.equal(state.options.electiveRequirement.passedCount, 2);
  assert.equal(state.options.electiveRequirement.allowedSelectionCount, 2);
  assert.equal(state.options.electiveRequirement.overdueCount, 2);
  assert.deepEqual(state.options.mandatory, [], 'a failed elective identity is not a mandatory retake');
  assert.equal(state.options.elective.length, 3);
  assert.ok(validateBuilder(context, state).issues.some((row) => row.code === 'MISSING_MANDATORY_ELECTIVE'));
  await save(f, substitute.offering, await slotsOf(f, substitute.offering));
  let result = await save(f, second.offering, await slotsOf(f, second.offering));
  assert.equal(result.validation.valid, true); assert.equal(result.creditHours.selected, 8);
  result = await markBuilderReady(f.draft._id, f.advisor, result.schedule.revision);
  assert.equal(result.schedule.status, 'READY_FOR_STUDENT_REVIEW');
  assert.ok(!result.schedule.courses.some((row) => row.courseId === failed.course._id));
  assert.ok(!(await stateOf(f)).state.options.elective.some((row) => [passed.course._id, otherPass.course._id].includes(row.courseId)));
  assert.equal(f.store.get(Record).length, 3, 'selecting elective meetings does not register courses or rewrite grades');
});

test('elective block duplication is refused and normal declaration changes see held alternative seats', async (t) => {
  const f = builderFixture(t); const { failed, substitute } = electiveSetup(f);
  await save(f, substitute.offering, await slotsOf(f, substitute.offering));
  await assert.rejects(save(f, failed.offering, await slotsOf(f, failed.offering)), (error) => error.status === 409
    && error.issues.some((row) => row.code === 'ELECTIVE_BLOCK_CONFLICT'));
  const rows = await slotsOf(f, substitute.offering);
  // Nine additional advising students fill a tutorial's final physical seat.
  for (let n = 0; n < 9; n++) f.store.get(Draft).push({ ...f.draft, _id: id(16000 + n), student: id(17000 + n),
    selectedMeetings: rows.map((slotId) => ({ slotId, offeringId: substitute.offering._id })) });
  f.store.get(Assignment).push({ _id: id(18000), academicTerm: f.term._id, student: id(18001), major: f.major._id,
    semesterNumber: 13, groupNumber: 1, tutorialNumber: 1 });
  assert.equal(capacityIssues(await readSeatState(f.term._id)).length, 0, 'normal students without a declaration do not occupy every alternative');
  f.store.get(Declaration).push({ academicTerm: f.term._id, student: id(18001), selections: [{ blockNumber: 1, courseOffering: substitute.offering._id }] });
  await assert.rejects(assertNormalSeatCapacity(f.term._id, null), errorCode('CAPACITY_EXCEEDED'));
});

test('elective obligations beyond the later-semester term cap remain outstanding warnings', async (t) => {
  const f = builderFixture(t); const { substitute, second } = electiveSetup(f);
  f.store.get(Record).splice(0, f.store.get(Record).length);
  await save(f, substitute.offering, await slotsOf(f, substitute.offering));
  const result = await save(f, second.offering, await slotsOf(f, second.offering));
  assert.equal(result.validation.valid, true);
  assert.ok(result.validation.issues.some((row) => row.code === 'MANDATORY_ELECTIVE_TERM_LIMIT'
    && row.remainingQuota === 2 && row.severity === 'WARNING'));
});

test('concurrent-course requirements may be completed during draft editing but must be satisfied before sharing', async (t) => {
  const f = builderFixture(t); const first = f.addCourse({ hours: [2, 0, 0] }); const concurrent = f.addCourse({ hours: [2, 0, 0] });
  first.course.corequisites = [concurrent.course._id]; fill(f, first.offering, first.course); fill(f, concurrent.offering, concurrent.course, 1);
  const saved = await save(f, first.offering, await slotsOf(f, first.offering));
  assert.ok(saved.validation.issues.some((row) => row.code === 'COREQUISITE_UNMET'));
  await assert.rejects(markBuilderReady(f.draft._id, f.advisor, saved.schedule.revision), errorCode('SCHEDULE_INVALID'));
  assert.equal((await save(f, concurrent.offering, await slotsOf(f, concurrent.offering))).validation.valid, true);
});

test('student slot-change submission stores one chosen mixed meeting, and its snapshot survives later Advisor edits', async (t) => {
  const f = builderFixture(t); const { course, offering } = f.addCourse({ hours: [4, 0, 0] }); fill(f, offering, course);
  const saved = await save(f, offering, await slotsOf(f, offering)); await markBuilderReady(f.draft._id, f.advisor, saved.schedule.revision);
  const created = [];
  t.mock.method(SlotRequest, 'create', async ([data]) => { const request = new SlotRequest(data); await request.validate(); created.push(request); return [request]; });
  t.mock.method(User.collection, 'updateOne', async () => ({ matchedCount: 1 }));
  t.mock.method(Notification, 'create', async () => ({}));
  const currentSlotId = saved.schedule.selectedMeetings[0].slotId;
  const res = await call(createSlotChangeRequest, { user: f.student, body: { courseId: course._id, componentType: 'LECTURE', currentSlotId, note: 'Prefer a later meeting.' } });
  assert.equal(res.statusCode, 201); assert.equal(res.body.request.currentSlots.length, 1);
  assert.equal(res.body.request.currentSlots[0].slotId, currentSlotId);
  const snapshot = JSON.stringify(created[0].currentSlots);
  await save(f, offering, []);
  assert.equal(JSON.stringify(created[0].currentSlots), snapshot);
});

test('Ready schedules in inactive terms remain readable by explicit term without exposing another student’s Draft', async (t) => {
  const f = builderFixture(t); const { course, offering } = f.addCourse(); fill(f, offering, course);
  const saved = await save(f, offering, await slotsOf(f, offering)); await markBuilderReady(f.draft._id, f.advisor, saved.schedule.revision);
  f.term.isActive = false;
  f.student.currentSemester = 8;
  const view = await call(getStudentSchedule, { params: { studentId: f.student._id }, query: { academicTermId: f.term._id }, user: f.student });
  assert.equal(view.statusCode, 200); assert.equal(view.body.student.semester, 6, 'historical views use the draft semester snapshot');
  assert.equal((await call(getStudentSchedule, { params: { studentId: f.student._id }, user: { ...f.student, _id: id(99) } })).statusCode, 403);
});

test('offering read capacities include draft seats and deduplicate retained assignments', async (t) => {
  const f = builderFixture(t); const { course, offering } = f.addCourse({ hours: [2, 0, 0] }); fill(f, offering, course);
  await save(f, offering, await slotsOf(f, offering)); const [meeting] = (await readSeatState(f.term._id)).meetings;
  const session = { sourceTemplateId: meeting.sourceTemplateId, courseOfferingId: offering._id, type: 'LECTURE', majorId: f.major._id,
    semesterNumber: 6, groupNumber: 1, tutorialNumber: null, day: meeting.day, slot: meeting.slot, weekPattern: meeting.weekPattern };
  let [row] = addSessionCapacities([session], [], [], f.store.get(Draft)); assert.equal(row.assignedStudentCount, 1);
  [row] = addSessionCapacities([session], [{ major: f.major._id, semesterNumber: 6, groupNumber: 1, student: f.student._id }], [], f.store.get(Draft));
  assert.equal(row.assignedStudentCount, 1); assert.equal(row.remainingCapacity, 19);
});

test('builder routes enforce live authentication/roles and return the full Draft to the assigned Advisor', async (t) => {
  const f = builderFixture(t); const previous = process.env.JWT_SECRET; process.env.JWT_SECRET = 'advising-builder-fixture-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  async function request(actor, { authorization, method = 'GET', path = `/${f.draft._id}`, body = {} } = {}) {
    const token = jwt.sign({ sub: actor._id, ver: actor.tokenVersion }, process.env.JWT_SECRET);
    return new Promise((resolve, reject) => {
      const res = response(); res.json = function (body) { this.body = body; resolve(this); return this; };
      builderRoutes.handle({ method, url: path, body, query: {}, get: () => authorization ?? `Bearer ${token}` }, res,
        (error) => reject(error ?? new Error('Unhandled builder route')));
    });
  }
  assert.equal((await request(f.advisor)).body.schedule.status, 'DRAFT');
  assert.equal((await request(f.coordinator)).statusCode, 200);
  assert.equal((await request(f.student)).statusCode, 403);
  assert.equal((await request(f.advisor, { authorization: '' })).statusCode, 401);
  const other = { ...f.advisor, _id: id(92) }; f.store.get(User).push(other); assert.equal((await request(other)).statusCode, 403);
  f.advisor.isActive = false; assert.equal((await request(f.advisor)).statusCode, 403);
});

test('mandatory removal queue combines literal search, Cairo dates, Advisor/status filters and pagination', async (t) => {
  const f = builderFixture(t); const { course } = f.addCourse({ semester: 4 }); f.advisor.email = 'belal.name@guc.edu.eg';
  const other = { ...f.advisor, _id: id(95), email: 'belalXname@guc.edu.eg' }; f.store.get(User).push(other);
  const request = { draft: f.draft._id, student: f.student._id, academicTerm: f.term._id, course: course._id, requestedBy: f.advisor._id,
    reason: 'Review makeup eligibility', status: 'PENDING' };
  f.store.get(Removal).push(
    { ...request, _id: id(19000), createdAt: '2026-11-10T22:30:00Z' },
    { ...request, _id: id(19001), createdAt: '2026-11-11T10:00:00Z' },
    { ...request, _id: id(19002), createdAt: '2026-11-11T22:30:00Z' },
    { ...request, _id: id(19003), createdAt: '2026-11-11T10:00:00Z', requestedBy: other._id },
    { ...request, _id: id(19004), createdAt: '2026-11-11T10:00:00Z', status: 'REJECTED' });
  const res = await call(listMandatoryCourseRemovalRequests, { user: f.coordinator, query: {
    search: 'belal.name', studentId: f.student._id, advisorId: f.advisor._id, status: 'pending',
    fromDate: '2026-11-11', toDate: '2026-11-11', limit: 1, page: 2 } });
  assert.equal(res.body.total, 2); assert.equal(res.body.requests.length, 1);
  assert.equal(idOf(res.body.requests[0].id), id(19000), 'late UTC time belongs to the next Cairo day');
  assert.equal((await call(listMandatoryCourseRemovalRequests, { query: { fromDate: '2026-11-12', toDate: '2026-11-11' } })).statusCode, 400);
  assert.equal((await call(listMandatoryCourseRemovalRequests, { query: { fromDate: '2026-02-30' } })).statusCode, 400);
  assert.equal((await call(getMandatoryCourseRemovalRequest, { params: { id: id(19000) } })).body.request.explanation, request.reason);
  assert.equal((await call(getMandatoryCourseRemovalRequest, { params: { id: 'bad' } })).statusCode, 400);
});

test('draft-scoped removal history authorizes live assignment and isolates draft, student and term', async (t) => {
  const f = builderFixture(t); const { course } = f.addCourse({ semester: 4 });
  const base = { draft: f.draft._id, student: f.student._id, academicTerm: f.term._id,
    course: course._id, requestedBy: f.advisor._id, reason: 'Review this obligation', status: 'PENDING' };
  f.store.get(Removal).push(
    { ...base, _id: id(19100), createdAt: '2026-11-10T10:00:00Z' },
    { ...base, _id: id(19101), createdAt: '2026-11-11T10:00:00Z', status: 'REJECTED', responseNote: 'Evidence insufficient', decidedBy: f.coordinator._id, decidedAt: '2026-11-12T10:00:00Z' },
    { ...base, _id: id(19102), draft: id(300) },
    { ...base, _id: id(19103), academicTerm: f.past._id },
    { ...base, _id: id(19104), student: id(301) });
  const req = { params: { draftId: f.draft._id }, user: f.advisor };
  const res = await call(listDraftMandatoryRemovalRequests, req);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.requests.map((row) => idOf(row.id)), [id(19101), id(19100)]);
  assert.equal(res.body.requests[0].explanation, base.reason);
  assert.equal(res.body.requests[0].decision.note, 'Evidence insufficient');
  assert.equal(res.body.requests[0].decision.decidedBy.fullName, 'Coordinator');
  assert.equal(res.body.requests[1].decision, null);
  assert.equal(f.writes.length, 0, 'history is read-only');
  assert.equal((await call(listDraftMandatoryRemovalRequests, { ...req, user: f.coordinator })).statusCode, 200);
  const other = { ...f.advisor, _id: id(302) }; f.store.get(User).push(other);
  assert.equal((await call(listDraftMandatoryRemovalRequests, { ...req, user: other })).statusCode, 403);
  f.student.assignedAdvisor = other._id;
  assert.equal((await call(listDraftMandatoryRemovalRequests, req)).statusCode, 403);
  assert.equal((await call(listDraftMandatoryRemovalRequests, { ...req, params: { draftId: 'bad' } })).statusCode, 400);
  assert.equal((await call(listDraftMandatoryRemovalRequests, { ...req, params: { draftId: id(999) } })).statusCode, 404);
});

test('draft removal-history route refuses missing authentication, students, other Advisors and inactive accounts', async (t) => {
  const f = builderFixture(t); const previous = process.env.JWT_SECRET; process.env.JWT_SECRET = 'draft-removal-history-fixture';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  async function request(actor, anonymous = false) {
    const token = jwt.sign({ sub: actor._id, ver: actor.tokenVersion }, process.env.JWT_SECRET);
    return new Promise((resolve, reject) => {
      const res = response(); res.json = function (body) { this.body = body; resolve(this); return this; };
      builderRoutes.handle({ method: 'GET', url: `/${f.draft._id}/mandatory-removal-requests`, query: {}, get: () => anonymous ? '' : `Bearer ${token}` }, res, reject);
    });
  }
  assert.deepEqual((await request(f.advisor)).body, { requests: [] });
  assert.equal((await request(f.coordinator)).statusCode, 200);
  assert.equal((await request(f.student)).statusCode, 403);
  assert.equal((await request(f.advisor, true)).statusCode, 401);
  const other = { ...f.advisor, _id: id(303) }; f.store.get(User).push(other);
  assert.equal((await request(other)).statusCode, 403);
  f.advisor.isActive = false;
  assert.equal((await request(f.advisor)).statusCode, 403);
});

test('rejected removal leaves mandatory selection unchanged and a failed approval rolls back both records', async (t) => {
  const f = builderFixture(t); const { course, offering } = f.addCourse({ semester: 4 }); fill(f, offering, course);
  await save(f, offering, await slotsOf(f, offering));
  await call(createMandatoryCourseRemovalRequest, { params: { draftId: f.draft._id }, user: f.advisor, body: { courseId: course._id, reason: 'Explain deferral' } });
  const requestId = idOf(f.store.get(Removal)[0]);
  f.failModel = 'DraftSchedule';
  const before = JSON.stringify([f.store.get(Draft), f.store.get(Removal)]);
  await assert.rejects(call(decideMandatoryCourseRemovalRequest('APPROVED'), { params: { id: requestId }, user: f.coordinator,
    body: { note: 'Approved' } }), /Simulated write failure/);
  assert.equal(JSON.stringify([f.store.get(Draft), f.store.get(Removal)]), before);
  f.failModel = null;
  const res = await call(decideMandatoryCourseRemovalRequest('REJECTED'), { params: { id: requestId }, user: f.coordinator, body: { note: 'Keep the course' } });
  assert.equal(res.body.request.status, 'REJECTED');
  assert.equal((await stateOf(f)).state.options.mandatory.length, 1);
  assert.equal((await getBuilder(f.draft._id, f.advisor)).schedule.courses[0].slots.length, 3);
});

test('missing academic evidence fails closed instead of silently permitting a completed course again', async (t) => {
  const f = builderFixture(t); const { course } = f.addCourse({ semester: 4 }); f.record(course, 'D', { term: id(999999) });
  await assert.rejects(getBuilder(f.draft._id, f.advisor), errorCode('ACADEMIC_HISTORY_INVALID'));
});

test('meeting locations come from server room records and missing rooms block sharing but allow cleanup', async (t) => {
  const f = builderFixture(t); const { course, offering } = f.addCourse({ hours: [2, 0, 0] }); fill(f, offering, course);
  const { context, state } = await stateOf(f);
  const [meeting] = availableSlots(context, state, offering._id).slots;
  assert.equal(meeting.roomLocation, f.store.get(Room)[0].roomLocation);
  await save(f, offering, [meeting.slotId]);
  f.store.get(Room).length = 0;
  const current = await stateOf(f);
  assert.ok(validateBuilder(current.context, current.state).issues.some((row) => row.code === 'SLOT_ROOM_UNAVAILABLE'));
  assert.equal((await save(f, offering, [])).schedule.courses.length, 0);
});

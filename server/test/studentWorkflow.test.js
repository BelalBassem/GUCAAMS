import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import Major from '../models/majorModel.js';
import Course from '../models/courseModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import LegacySchedule from '../models/scheduleModel.js';
import AcademicTerm from '../models/termModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import MandatoryCourseRemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import SwapRequest from '../models/swapRequestModel.js';
import { getMyProfile, listStudents, getStudentDetails } from '../controllers/userController.js';
import { listAdvisingStudents, getAdvisingStudent, getFilterOptions } from '../controllers/advisingStudentController.js';
import { overviewAdvisingEvidence } from '../../client/src/utils/advisingEvidence.js';

const id = () => String(new mongoose.Types.ObjectId());
const idOf = (value) => String(value?._id ?? value);
function matches(row, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$and') return value.every((condition) => matches(row, condition));
    if (key === '$or') return value.some((condition) => matches(row, condition));
    if (value instanceof RegExp) return value.test(row[key]);
    if (value?.$in) return value.$in.some((item) => idOf(item) === idOf(row[key]));
    return idOf(value) === idOf(row[key]);
  });
}
function query(rows, { one = false, populate } = {}) {
  let result = rows.map((row) => ({ ...row }));
  return {
    select() { return this; },
    populate(...args) { if (populate) result = result.map((row) => populate(row, ...args)); return this; },
    sort(fields) {
      const [field, direction] = Object.entries(fields)[0];
      result.sort((a, b) => a[field] < b[field] ? -direction : a[field] > b[field] ? direction : 0);
      return this;
    },
    lean() { return this; },
    then(resolve, reject) { return Promise.resolve(one ? result[0] ?? null : result).then(resolve, reject); },
  };
}
function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}
const fail = (error) => { throw error; };
const assigned = { workflowStatus: 'SCHEDULE_ASSIGNED', workflowStatusLabel: 'Schedule Assigned' };
const unassigned = { workflowStatus: 'NO_SCHEDULE_YET', workflowStatusLabel: 'No Schedule Yet' };
const notStarted = { workflowStatus: 'NOT_STARTED', workflowStatusLabel: 'Not Started' };
function assertWorkflow(row, expected) {
  assert.equal(row.workflowStatus, expected.workflowStatus);
  assert.equal(row.workflowStatusLabel, expected.workflowStatusLabel);
  assert.equal(row.blockingStep, null);
}
function fixture(t) {
  const major = { _id: id(), name: 'Computer Science and Engineering' };
  const term = { _id: id(), name: 'Winter 2027', isActive: true, isArchived: false };
  const userUpdatedAt = new Date('2026-10-01T00:00:00Z');
  const student = { _id: id(), fullName: 'Assigned Normal', email: 'assigned@student.guc.edu.eg', studentId: '61-0001',
    role: 'normal_student', isActive: true, major, currentSemester: 7, gpa: 87 / 30, academicStanding: 'Good Standing', updatedAt: userUpdatedAt };
  const users = [student,
    { ...student, _id: id(), fullName: 'Unassigned Normal', email: 'unassigned@student.guc.edu.eg', studentId: '61-0002', scheduleStatus: 'Schedule Assigned' },
    { ...student, _id: id(), fullName: 'Advising Student', email: 'advising@student.guc.edu.eg', studentId: '61-0003', role: 'advising_student', scheduleStatus: 'Draft' },
    { ...student, _id: id(), fullName: 'Teaching Staff', email: 'staff@guc.edu.eg', role: 'staff' },
  ];
  const latest = { _id: id(), student: student._id, academicTerm: term._id, major: major._id,
    semesterNumber: 7, groupNumber: 2, tutorialNumber: 1,
    createdAt: new Date('2026-10-07T00:00:00Z'), updatedAt: new Date('2026-10-08T00:00:00Z') };
  // Deliberately unsorted to exercise the latest-assignment lookup.
  const schedules = [{ ...latest, _id: id(), academicTerm: id(), groupNumber: 1, updatedAt: userUpdatedAt }, latest];
  const courses = [];
  const workflowRows = new Map([DraftSchedule, ScheduleActivity, SlotChangeRequest, MandatoryCourseRemovalRequest,
    ExtraHoursRequest, ExtraHoursCharge, ExitExamRequest, SwapRequest].map((model) => [model, []]));
  t.mock.method(AcademicTerm, 'findOne', () => query([term], { one: true }));
  for (const [model, rows] of workflowRows) t.mock.method(model, 'find', (filter) => query(rows.filter((row) => matches(row, filter))));
  t.mock.method(Course, 'find', (filter) => query(courses.filter((row) => matches(row, filter))));
  t.mock.method(User, 'find', (filter) => query(users.filter((row) => matches(row, filter))));
  t.mock.method(User, 'findOne', (filter) => query(users.filter((row) => matches(row, filter)), { one: true }));
  t.mock.method(Major, 'findById', (key) => query(idOf(key) === major._id ? [major] : [], { one: true }));
  const find = t.mock.method(StudentSchedule, 'find', (filter) => query(schedules.filter((row) => matches(row, filter))));
  const findOne = t.mock.method(StudentSchedule, 'findOne', (filter) => query(schedules.filter((row) => matches(row, filter)), {
    one: true,
    populate: (row, path) => path === 'academicTerm' ? { ...row, academicTerm: term } : row,
  }));
  for (const method of ['find', 'findOne']) t.mock.method(LegacySchedule, method, () => {
    throw new Error('Workflow APIs must not read legacy Schedule records');
  });
  return { users, major, term, schedules, courses, latest, find, findOne, workflowRows };
}

test('probation overview omits current-semester courses for both student detail APIs', async (t) => {
  const f = fixture(t);
  const student = f.users[2];
  student.currentSemester = 9;
  student.gpa = 3.897;
  student.academicStanding = 'Probation';
  student.advisingReasons = ['PROBATION'];
  student.advisingEvidence = ['DMET901', 'CSEN903', 'CSEN901'].map((code) => {
    const courseId = id();
    f.courses.push({ _id: courseId, majors: [f.major._id], recommendedSemesters: [
      { major: id(), semester: 1 }, { major: f.major._id, semester: 9 },
    ] });
    return { courseId, courseCode: code, source: 'UNPASSED', originTerm: 'Winter 2026', overdue: false, grades: [] };
  });
  const before = JSON.stringify(student);
  const coordinator = response();
  await getStudentDetails({ params: { id: student._id } }, coordinator);
  const advisor = response();
  await getAdvisingStudent({ params: { id: student._id } }, advisor, fail);
  for (const result of [coordinator.body, advisor.body.student]) {
    assert.equal(result.gpa, 3.897);
    assert.equal(result.academicStanding, 'Probation');
    assert.deepEqual(result.advisingReasons, ['PROBATION']);
    assert.deepEqual(result.advisingEvidence.map((item) => item.recommendedSemester), [9, 9, 9]);
    assert.deepEqual(overviewAdvisingEvidence(result), []);
  }
  assert.equal(JSON.stringify(student), before, 'Detail reads must not change GPA, reasons, or stored evidence');
});

test('overview retains supporting older courses and excludes current courses across combined reasons', () => {
  const past = { courseId: 'past', courseCode: 'AS102', recommendedSemester: 1, source: 'UNPASSED', overdue: true, grades: ['FF'] };
  const current = { courseId: 'current', courseCode: 'CSEN901', recommendedSemester: 9, source: 'UNPASSED', overdue: true, grades: ['F'] };
  const recent = { ...past, courseId: 'recent', overdue: false };
  const blocked = { courseId: 'blocked', recommendedSemester: 9, source: 'PREREQUISITE_BLOCKED', prerequisites: ['past'] };
  const unrelated = { ...past, courseId: 'unrelated' };
  const advanced = { courseId: 'advanced', recommendedSemester: 10, source: 'ADVANCED_COURSES' };
  const base = { currentSemester: 9, advisingEvidence: [past, current, recent, blocked, unrelated, advanced] };
  assert.deepEqual(overviewAdvisingEvidence({ ...base, advisingReasons: ['PROBATION'] }), []);
  assert.deepEqual(overviewAdvisingEvidence({ ...base, advisingReasons: ['PROBATION', 'FAILED_COURSES'] }), [past, unrelated]);
  assert.deepEqual(overviewAdvisingEvidence({ ...base, advisingReasons: ['PREREQUISITE_BLOCKED'] }), [past]);
  assert.deepEqual(overviewAdvisingEvidence({ ...base, advisingReasons: ['ADVANCED_COURSES'] }), [advanced]);
  assert.deepEqual(overviewAdvisingEvidence({ ...base, advisingReasons: [] }), []);
  assert.deepEqual(overviewAdvisingEvidence({ ...base, advisingReasons: ['TRANSFER'] }), []);
  assert.deepEqual(overviewAdvisingEvidence(undefined), []);
});

test('student directory derives active-term assignments and advising state, ignoring stale user status', async (t) => {
  const f = fixture(t);
  const res = response();
  await listStudents({ query: {} }, res);
  assert.equal(res.body.length, 3, 'Staff accounts must not enter the student directory');
  for (const user of f.users.slice(0, 3)) {
    const row = res.body.find((entry) => entry.id === user._id);
    assert.equal(row.gpa, user.gpa);
    assertWorkflow(row, user === f.users[0] ? assigned : user.role === 'advising_student' ? notStarted : unassigned);
    assert.equal(new Date(row.updatedAt).getTime(), new Date(user === f.users[0] ? f.latest.updatedAt : user.updatedAt).getTime());
  }
  const filter = f.find.mock.calls[0].arguments[0];
  assert.deepEqual(Object.keys(filter), ['student']);
  assert.deepEqual(new Set(filter.student.$in), new Set(f.users.slice(0, 3).map((user) => user._id)));
});

test('directory filters accept workflow codes, display labels and the existing none alias', async (t) => {
  fixture(t);
  for (const workflowStatus of ['SCHEDULE_ASSIGNED', 'Schedule Assigned', ' schedule assigned ']) {
    const res = response();
    await listStudents({ query: { workflowStatus } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.length, 1);
    assertWorkflow(res.body[0], assigned);
  }
  for (const workflowStatus of ['NO_SCHEDULE_YET', 'No Schedule Yet', ' no   schedule yet ', 'none']) {
    const res = response();
    await listStudents({ query: { workflowStatus } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.length, 1);
    res.body.forEach((row) => assertWorkflow(row, unassigned));
  }
  const invalid = response();
  await listStudents({ query: { workflowStatus: 'made up' } }, invalid);
  assert.equal(invalid.statusCode, 400);
});

test('student directory accepts semester 15 and rejects non-positive or unsafe semester filters', async (t) => {
  const f = fixture(t);
  f.users[0].currentSemester = 15;
  const res = response();
  await listStudents({ query: { currentSemester: '15', workflowStatus: 'Schedule Assigned' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.length, 1);
  assert.equal(res.body[0].currentSemester, 15);
  for (const currentSemester of ['0', '-1', '1.5', '9007199254740992']) {
    const invalid = response();
    await listStudents({ query: { currentSemester } }, invalid);
    assert.equal(invalid.statusCode, 400);
  }
});

test('profiles agree with the student directory for both student roles and omit workflow for staff', async (t) => {
  const f = fixture(t);
  for (const [index, user] of f.users.entries()) {
    const populate = t.mock.fn(async () => {});
    const res = response();
    await getMyProfile({ user: { ...user, major: user.major._id, populate } }, res);
    if (user.role === 'staff') assert.equal(Object.hasOwn(res.body, 'workflowStatus'), false);
    else {
      assertWorkflow(res.body, index === 0 ? assigned : user.role === 'advising_student' ? notStarted : unassigned);
      assert.equal(res.body.gpa, user.gpa);
      assert.equal(res.body.academicStanding, user.academicStanding);
    }
    assert.equal(populate.mock.callCount(), user.role === 'advising_student' ? 1 : 0);
  }
  assert.equal(f.find.mock.callCount(), 3, 'Profiles use the shared batch assignment reader');
});

test('student details expose the latest generated group/tutorial assignment or an explicit empty state', async (t) => {
  const f = fixture(t);
  for (const [index, user] of f.users.slice(0, 3).entries()) {
    const res = response();
    await getStudentDetails({ params: { id: user._id } }, res);
    assert.equal(res.body.gpa, user.gpa);
    assert.equal(res.body.academicStanding, user.academicStanding);
    assertWorkflow(res.body, index === 0 ? assigned : user.role === 'advising_student' ? notStarted : unassigned);
    if (index === 0) {
      assert.equal(res.body.schedule.id, f.latest._id);
      assert.deepEqual(res.body.schedule.term, { id: f.term._id, name: f.term.name });
      assert.equal(res.body.schedule.groupNumber, 2);
      assert.equal(res.body.schedule.studyGroupNumber, 2);
      assert.equal(res.body.schedule.tutorialNumber, 1);
      assert.equal(res.body.schedule.semester, 7);
      assert.equal(res.body.schedule.status, 'published');
    } else assert.equal(res.body.schedule, null);
  }
  const missing = response();
  await getStudentDetails({ params: { id: id() } }, missing);
  assert.equal(missing.statusCode, 404);
});

test('advising views ignore legacy assignments and stored stage labels', async (t) => {
  const f = fixture(t);
  const advising = f.users[2];
  for (const hasAssignment of [false, true]) {
    if (hasAssignment) f.schedules.push({ ...f.latest, _id: id(), student: advising._id });
    const list = response();
    await listAdvisingStudents({ query: {}, user: { _id: id() } }, list, fail);
    const details = response();
    await getAdvisingStudent({ params: { id: advising._id } }, details, fail);
    for (const row of [list.body.students[0], details.body.student]) {
      assertWorkflow(row, notStarted);
      assert.equal(row.scheduleStatus, 'NOT_STARTED');
      assert.equal(row.gpa, advising.gpa);
      assert.equal(row.academicStanding, advising.academicStanding);
    }
  }
});

test('both directory APIs accept standing labels/codes and combine standing with search and other filters', async (t) => {
  const f = fixture(t);
  const probation = f.users[2];
  probation.gpa = 3.7;
  probation.academicStanding = 'Probation';
  for (const academicStanding of ['Probation', 'PROBATION', ' probation ']) {
    const all = response();
    await listStudents({ query: { academicStanding, q: probation.studentId, studentType: 'ADVISING', majorId: f.major._id } }, all);
    assert.equal(all.statusCode, 200);
    assert.deepEqual(all.body.map((row) => row.id), [probation._id]);
    const advising = response();
    await listAdvisingStudents({ query: { academicStanding, search: probation.studentId, majorId: f.major._id }, user: { _id: id() } }, advising, fail);
    assert.equal(advising.statusCode, 200);
    assert.deepEqual(advising.body.students.map((row) => row.id), [probation._id]);
  }
  for (const academicStanding of ['Good Standing', 'GOOD_STANDING', ' good   standing ']) {
    const all = response();
    await listStudents({ query: { academicStanding } }, all);
    assert.equal(all.statusCode, 200);
    assert.equal(all.body.length, 2);
    const advising = response();
    await listAdvisingStudents({ query: { academicStanding }, user: { _id: id() } }, advising, fail);
    assert.equal(advising.statusCode, 200);
    assert.deepEqual(advising.body.students, []);
  }
  for (const academicStanding of ['Academic Warning', 'UNKNOWN', ['PROBATION'], { value: 'PROBATION' }]) {
    const all = response();
    await listStudents({ query: { academicStanding } }, all);
    assert.equal(all.statusCode, 400);
    const advising = response();
    await listAdvisingStudents({ query: { academicStanding }, user: { _id: id() } }, advising, fail);
    assert.equal(advising.statusCode, 400);
  }
  const cleared = response();
  await listAdvisingStudents({ query: { academicStanding: '' }, user: { _id: id() } }, cleared, fail);
  assert.equal(cleared.body.students.length, 1);
});

test('advisor filter options expose both academic standings even when none are on probation', async (t) => {
  const f = fixture(t);
  t.mock.method(Major, 'find', () => query([f.major]));
  const res = response();
  await getFilterOptions({}, res, fail);
  assert.deepEqual(res.body.academicStandings, [
    { value: 'GOOD_STANDING', label: 'Good Standing' }, { value: 'PROBATION', label: 'Probation' },
  ]);
});

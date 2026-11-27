import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { emptyDays } from '../config/generatedTimetable.js';
import { templateMeetings } from '../config/advisingSeats.js';
import { serializeTemplateSessions, coursesFromSessions, eligibleSchedulePairs, studentScheduleResponse } from '../controllers/generatedScheduleReadService.js';
import { addSessionCapacities, getCourseOfferingSchedule } from '../controllers/courseOfferingScheduleController.js';
import { createSchedulePdf } from '../config/schedulePdf.js';
import { buildNotificationSeedPlan } from '../seeds/seedNotifications.js';
import { ROLES } from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';
import Major from '../models/majorModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import { getMyCourseTimetable, getMyRegisteredCourses, downloadMySchedule, getStudentSchedule } from '../controllers/scheduleController.js';
import { advisingScheduleReader } from '../config/slotChangeSchedule.js';
import offeringRoutes from '../routes/courseOfferingRoutes.js';
import scheduleRoutes from '../routes/scheduleRoutes.js';
import { builderFixture, id } from './advisingBuilderFixture.js';

const oid = (number) => new mongoose.Types.ObjectId(number.toString(16).padStart(24, '0'));
const course = { _id: oid(1), code: 'CSEN 101', name: 'Introduction to Computer Science', lectureHours: 2, tutorialHours: 2, labHours: 1, courseType: 'CORE' };
const offering = { _id: oid(2), course };
const room = { _id: oid(3), roomLocation: 'C1.101' };
const major = { _id: oid(4), name: 'Computer Science and Engineering' };
const term = { _id: oid(5), name: 'Winter 2026', isActive: true };
const assignment = { academicTerm: term._id, student: oid(6), major: major._id, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 };
const student = { _id: oid(6), fullName: 'Normal Student', studentId: '70-1000', role: 'normal_student', currentSemester: 1, major: major._id };
function template(id, groupNumber, tutorialNumber) {
  const entry = { _id: oid(id), academicTerm: term._id, major: major._id, semesterNumber: 1, groupNumber,
    ...(tutorialNumber ? { tutorialNumber } : {}), publicationStatus: 'published', ...emptyDays() };
  const meeting = (componentType) => ({ courseOffering: new mongoose.Types.ObjectId(String(offering._id)), componentType,
    room: room._id, instructor: { name: 'Dr. Teacher', instructorType: componentType === 'LECTURE' ? 'Lecturer' : componentType === 'TUTORIAL' ? 'TA Tutorial' : 'TA Lab' } });
  if (tutorialNumber) { entry.sunday[0].everyWeek = meeting('TUTORIAL'); entry.monday[0].oddWeeks = meeting('LAB'); }
  else entry.saturday[0].everyWeek = meeting('LECTURE');
  return entry;
}
const lecture1 = template(10, 1); const tutorial11 = template(11, 1, 1);
const tutorial12 = template(12, 1, 2); const lecture2 = template(20, 2); const tutorial21 = template(21, 2, 1);
const serialize = (templates) => serializeTemplateSessions(templates, [offering], [room], [major]);
const response = () => ({ code: 200, body: null, headers: {}, status(code) { this.code = code; return this; },
  json(body) { this.body = body; return this; }, setHeader(key, value) { this.headers[key] = value; }, send(body) { this.body = body; return this; } });
const query = (value) => ({ populate() { return this; }, select() { return this; }, lean: async () => value });

test('component meetings with separately instantiated Mongo IDs produce one course and one credit-hour weight', () => {
  const sessions = serialize([lecture1, tutorial11]);
  const courses = coursesFromSessions(sessions);
  assert.equal(courses.length, 1); assert.equal(courses[0].creditHours, 5);
  assert.deepEqual(Object.keys(courses[0].details), ['LECTURE', 'TUTORIAL', 'LAB']);
  assert.equal(sessions[1].groupNumber, 1); assert.equal(sessions[1].tutorialNumber, 1);
  assert.equal(sessions[2].labNumber, 1); assert.equal(sessions[0].room.roomLocation, 'C1.101');
  assert.equal(sessions[0].instructors[0].name, 'Dr. Teacher');
  assert.equal(new Set(sessions.map((entry) => entry.id)).size, sessions.length);
});

test('eligible pairs retain same-lecture alternatives and never combine neighboring tutorials', () => {
  const lectures = [lecture1, lecture2]; const tutorials = [tutorial11, tutorial12, tutorial21];
  const all = serialize([...lectures, ...tutorials]);
  const groups = eligibleSchedulePairs(assignment, serialize([lecture1, tutorial11]), lectures, tutorials, all);
  assert.deepEqual(groups.map((entry) => [entry.groupNumber, entry.tutorialNumber]), [[1, 2], [2, 1]]);
  for (const group of groups) {
    assert.equal(group.schedule.length, 1); assert.equal(group.schedule[0].slots.length, 3);
    assert.ok(group.schedule[0].slots.every(({ meetings }) => meetings[0].type === 'LECTURE' || meetings[0].tutorialNumber === group.tutorialNumber));
  }
  const draft = { ...tutorial12, publicationStatus: 'draft' };
  assert.equal(eligibleSchedulePairs(assignment, all, lectures, [draft], all).length, 0);
});

test('offering counts use real unique assignments per cohort/pair and full physical capacities', () => {
  const assignments = Array.from({ length: 20 }, (_, index) => ({ ...assignment, student: oid(100 + index), tutorialNumber: index < 10 ? 1 : 2 }));
  assignments.push(assignments[0], { ...assignment, major: oid(99), student: oid(999) });
  const sessions = addSessionCapacities(serialize([lecture1, tutorial11, tutorial12, lecture2]), assignments);
  assert.equal(sessions[0].assignedStudentCount, 20); assert.equal(sessions[0].maximumCapacity, 20); assert.equal(sessions[0].remainingCapacity, 0);
  assert.equal(sessions[1].assignedStudentCount, 10); assert.equal(sessions[1].remainingCapacity, 0);
  assert.equal(sessions[2].assignedStudentCount, 10); assert.equal(sessions[2].maximumCapacity, 10);
  assert.equal(sessions.at(-1).assignedStudentCount, 0); assert.equal(sessions.at(-1).remainingCapacity, 20);
});

test('normal assignments export without fake processing; advising assignments remain Not Started', async () => {
  const schedule = { term, assignment, sessions: serialize([lecture1, tutorial11]) };
  const normal = studentScheduleResponse(student, schedule);
  assert.equal(normal.exportable, true); assert.equal(normal.processed, false); assert.equal(normal.status, 'SCHEDULE_ASSIGNED');
  const advising = studentScheduleResponse({ ...student, role: 'advising_student' }, schedule);
  assert.equal(advising.exportable, false); assert.equal(advising.status, 'NOT_STARTED');
  const pdf = await createSchedulePdf(student, schedule);
  assert.ok(pdf.subarray(0, 8).toString().startsWith('%PDF-')); assert.ok(pdf.toString().includes('%%EOF'));
});

test('notification plan covers all roles, chooses emails deterministically, and preserves read states on rerun', () => {
  const users = ROLES.map((role, index) => ({ _id: oid(200 + index), role, isActive: true, email: `${role}@example.com` }));
  users.push({ _id: oid(210), role: 'staff', isActive: true, email: 'aaa@example.com' });
  const first = buildNotificationSeedPlan(users);
  assert.equal(first.newNotifications.length, 6);
  assert.equal(first.selected.find((entry) => entry.user.role === 'staff').user.email, 'aaa@example.com');
  const saved = first.newNotifications.map((entry) => ({ ...entry, isRead: true, readAt: new Date() }));
  assert.equal(buildNotificationSeedPlan(users, saved).newNotifications.length, 0);
  assert.ok(saved.every((entry) => entry.isRead));
  assert.throws(() => buildNotificationSeedPlan(users.filter((entry) => entry.role !== 'advisor')), /No active advisor/);
  assert.throws(() => buildNotificationSeedPlan(users, [{ ...saved[0], recipient: oid(999) }]), /conflicts/);
});

test('new read endpoints retain administrator-only offering and student-only download permissions', () => {
  for (const [router, path, allowed] of [[offeringRoutes, '/:id/schedule', ['administrator']],
    [scheduleRoutes, '/download', ['normal_student', 'advising_student']],
    [scheduleRoutes, '/my-courses/:courseId/timetable', ['normal_student', 'advising_student']]]) {
    const guard = router.stack.find((layer) => layer.route?.path === path).route.stack[1].handle;
    for (const role of ROLES) {
      const res = response(); let passed = false;
      guard({ user: { role } }, res, () => { passed = true; });
      assert.equal(passed, allowed.includes(role));
      if (!passed) assert.equal(res.code, 403);
    }
  }
});

test('My Courses shows the full published timetable and marks exact assignments for both student types', async (t) => {
  const f = builderFixture(t);
  const { course, offering } = f.addCourse();
  const other = f.addCourse();
  f.addMeeting(offering);
  f.addMeeting(offering, { group: 2 });
  f.addMeeting(offering, { group: 3, published: false });
  f.addMeeting(other.offering, { slot: 5, group: 2 });
  f.addMeeting(offering, { type: 'TUTORIAL', slot: 2 });
  f.addMeeting(offering, { type: 'TUTORIAL', slot: 2, tutorial: 2 });
  f.addMeeting(offering, { type: 'LAB', slot: 3, pattern: 'oddWeeks' });
  f.addMeeting(offering, { type: 'LAB', slot: 3, pattern: 'oddWeeks', tutorial: 2 });
  f.addMeeting(offering, { type: 'LAB', slot: 3, pattern: 'evenWeeks', tutorial: 2 });
  const lectures = f.store.get(Lecture);
  lectures.push({ ...lectures[0], _id: id(2500), academicTerm: f.past._id, groupNumber: 4 });
  const normal = { _id: id(100), role: 'normal_student' };
  f.store.get(StudentSchedule).push({ student: normal._id, academicTerm: f.term._id,
    major: f.major._id, semesterNumber: 6, groupNumber: 1, tutorialNumber: 1 });

  const read = async (user, courseId = course._id) => {
    const res = response();
    await getMyCourseTimetable({ user, params: { courseId } }, res, (error) => { throw error; });
    return res;
  };
  const normalView = await read(normal);
  assert.equal(normalView.code, 200);
  assert.equal(normalView.body.slots.length, 5);
  const { sessions } = normalView.body;
  assert.equal(sessions.length, 7);
  assert.equal(new Set(sessions.map((meeting) => meeting.id)).size, 7);
  assert.deepEqual(sessions.filter((meeting) => meeting.isAssigned).map((meeting) => meeting.type), ['LECTURE', 'TUTORIAL', 'LAB']);
  assert.ok(sessions.filter((meeting) => meeting.isAssigned).every((meeting) => meeting.groupNumber === 1
    && (meeting.type === 'LECTURE' || meeting.tutorialNumber === 1)));
  assert.ok(sessions.every((meeting) => meeting.groupNumber <= 2 && meeting.roomLocation && meeting.instructors[0] === 'Teacher'));
  assert.equal((await read(normal, other.course._id)).code, 404);
  assert.equal((await read(normal, 'bad-id')).code, 400);

  const references = templateMeetings({ lectures, tutorials: f.store.get(Tutorial) }).filter((meeting) =>
    meeting.courseOffering === offering._id && (
      (meeting.componentType === 'LECTURE' && meeting.groupNumber === 2)
      || (meeting.componentType === 'TUTORIAL' && meeting.tutorialNumber === 1)
      || (meeting.componentType === 'LAB' && meeting.tutorialNumber === 2 && meeting.weekPattern === 'EVEN_WEEKS')
    )).map(({ slotId }) => ({ offeringId: offering._id, slotId }));
  f.draft.selectedMeetings = references;
  for (const status of ['READY_FOR_STUDENT_REVIEW', 'PROCESSED']) {
    f.draft.status = status;
    const advisingView = await read(f.student);
    assert.equal(advisingView.code, 200);
    assert.equal(advisingView.body.sessions.length, 7);
    assert.deepEqual(advisingView.body.sessions.filter((meeting) => meeting.isAssigned).map((meeting) => meeting.id),
      references.map((reference) => reference.slotId));
    assert.equal((await read(f.student, other.course._id)).code, 404);
  }
  f.draft.status = 'DRAFT';
  assert.equal((await read(f.student)).code, 404);
  assert.deepEqual(f.writes, []);
});

test('registered-course and PDF controllers read the exact assigned pair without writes', async () => {
  const mocks = [
    mock.method(AcademicTerm, 'findOne', () => query(term)), mock.method(StudentSchedule, 'findOne', () => query(assignment)),
    mock.method(Lecture, 'findOne', () => query(lecture1)), mock.method(Tutorial, 'findOne', () => query(tutorial11)),
    mock.method(ElectiveSchedule, 'findOne', () => query(null)), mock.method(ElectiveDeclaration, 'findOne', () => query(null)),
    mock.method(CourseOffering, 'find', () => query([offering])), mock.method(Room, 'find', () => query([room])), mock.method(Major, 'find', () => query([major])),
    // #81: an advising schedule that is Ready but not processed yet.
    mock.method(advisingScheduleReader, 'read', async () => ({ status: 'READY_FOR_STUDENT_REVIEW', revision: 1, semesterNumber: 1, courses: [] })),
  ];
  try {
    const next = (error) => { throw error; };
    const courses = response(); await getMyRegisteredCourses({ user: student }, courses, next);
    assert.equal(courses.body.courses.length, 1); assert.equal(courses.body.totalCreditHours, 5);
    const download = response(); await downloadMySchedule({ user: student }, download, next);
    assert.equal(download.headers['Content-Type'], 'application/pdf');
    assert.match(download.headers['Content-Disposition'], /schedule-70-1000-Winter-2026.pdf/);
    assert.ok(download.body.length > 100);
    const advising = response(); await downloadMySchedule({ user: { ...student, role: 'advising_student' } }, advising, next);
    assert.equal(advising.code, 403);
    const other = response(); await getStudentSchedule({ user: student, params: { studentId: String(oid(999)) } }, other, next);
    assert.equal(other.code, 403);
  } finally { mocks.forEach((entry) => entry.mock.restore()); }
});

test('offering schedule returns every simultaneous option and live subgroup occupancy', async () => {
  const mocks = [mock.method(CourseOffering, 'findById', () => query({ ...offering, term: term._id })),
    mock.method(CourseOffering, 'find', () => query([offering])), mock.method(AcademicTerm, 'findById', () => query(term)),
    mock.method(Lecture, 'find', () => query([lecture1])), mock.method(Tutorial, 'find', () => query([tutorial11, tutorial12])),
    mock.method(ElectiveSchedule, 'find', () => query([])), mock.method(ElectiveDeclaration, 'find', () => query([])),
    mock.method(StudentSchedule, 'find', () => query([assignment])), mock.method(DraftSchedule, 'find', () => query([])),
    mock.method(Room, 'find', () => query([room])), mock.method(Major, 'find', () => query([major]))];
  try {
    const res = response(); await getCourseOfferingSchedule({ params: { id: String(offering._id) } }, res, (error) => { throw error; });
    assert.equal(res.body.sessions.length, 5); assert.equal(res.body.slots.length, 5);
    assert.deepEqual(res.body.sessions.filter((entry) => entry.type === 'TUTORIAL').map((entry) => entry.assignedStudentCount), [1, 0]);
  } finally { mocks.forEach((entry) => entry.mock.restore()); }
});

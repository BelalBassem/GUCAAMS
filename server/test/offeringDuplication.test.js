import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import AcademicTerm from '../models/termModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import OfferingDuplication from '../models/offeringDuplicationModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import Elective from '../models/electiveScheduleModel.js';
import Room from '../models/roomModel.js';
import Major from '../models/majorModel.js';
import User from '../models/userModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import { emptyDays } from '../config/generatedTimetable.js';
import { copyDuplicationLayouts, reviewDuplication } from '../config/offeringDuplication.js';
import { queueDuplication, processDuplication, editDuplication, publishDuplication } from '../controllers/offeringDuplicationController.js';

const id = (value) => value.toString(16).padStart(24, '0');
const [source, target, major, teacher, , room, room2, tutorialRoom] = Array.from({ length: 8 }, (_, i) => id(i + 1));
const lecturer = { userId: teacher, name: 'Lecturer', instructorType: 'Lecturer' };
const tutor = { userId: teacher, name: 'Lecturer', instructorType: 'TA Tutorial' };
const sourceCourse = { _id: id(30), code: 'CSEN101', courseType: 'CORE', majors: [major], recommendedSemesters: [{ major, semester: 1 }],
  lectureHours: 2, tutorialHours: 2, labHours: 0 };
const otherCourse = { ...sourceCourse, _id: id(31), code: 'CSEN102', recommendedSemesters: [{ major, semester: 3 }], tutorialHours: 0 };
const roster = [lecturer, tutor];
const user = { _id: teacher, fullName: 'Lecturer', teachingMajor: major, role: 'staff', isActive: true };
const majors = [{ _id: major, name: 'Computer Science and Engineering' }];
const rooms = [{ _id: room, roomType: 'LECTURE' }, { _id: room2, roomType: 'LECTURE' }, { _id: tutorialRoom, roomType: 'TUTORIAL' }];
const sourceOffering = { _id: id(15), term: source, course: sourceCourse, instructors: roster, publicationStatus: 'published' };
const existingOffering = { _id: id(20), term: target, course: otherCourse, instructors: [lecturer], publicationStatus: 'published' };
const cohort = { major, semesterNumber: 1, groupNumber: 1 };

function sourceSchedules() {
  const lecture = { ...cohort, ...emptyDays(), academicTerm: source, plannedStudentCount: 14, publicationStatus: 'published' };
  const tutorial = { ...cohort, ...emptyDays(), tutorialNumber: 1, academicTerm: source, plannedStudentCount: 7, publicationStatus: 'published' };
  lecture.saturday[0].everyWeek = { courseOffering: sourceOffering._id, componentType: 'LECTURE', room, instructor: lecturer };
  tutorial.sunday[0].everyWeek = { courseOffering: sourceOffering._id, componentType: 'TUTORIAL', room: tutorialRoom, instructor: tutor };
  lecture.monday[0].everyWeek = { courseOffering: id(16), componentType: 'LECTURE', room, instructor: lecturer };
  return { lectures: [lecture], tutorials: [tutorial], electives: [], offerings: [sourceOffering] };
}

test('copy remaps meetings for new offerings and carries neither source publication nor student state', () => {
  const layouts = copyDuplicationLayouts(sourceSchedules(), new Map([[sourceOffering._id, id(17)]]));
  assert.equal(layouts.meetings.length, 2);
  assert.deepEqual(layouts.meetings.map((row) => [row.courseOffering, row.day, row.slot, row.maximumCapacity]),
    [[id(17), 'saturday', 1, 20], [id(17), 'sunday', 1, 10]]);
  assert.ok(layouts.groups.every((row) => !Object.hasOwn(row, 'plannedStudentCount') && !Object.hasOwn(row, 'publicationStatus')));
  assert.ok(layouts.meetings.every((row) => !Object.hasOwn(row, 'assignedStudentCount') && !Object.hasOwn(row, 'remainingCapacity')));
});

test('review checks both resources, recurrence, target capacity, and timetable removal', () => {
  const newOffering = { ...sourceOffering, _id: id(17), term: target, publicationStatus: 'draft' };
  const layouts = copyDuplicationLayouts(sourceSchedules(), new Map([[sourceOffering._id, newOffering._id]]));
  const batch = { ...layouts, target, created: [{ offeringId: newOffering._id, code: sourceCourse.code, layoutCohorts: [`${major}:1`] }] };
  const conflicting = { ...cohort, ...emptyDays(), academicTerm: target, semesterNumber: 3 };
  conflicting.saturday[0].everyWeek = { courseOffering: existingOffering._id, componentType: 'LECTURE', room, instructor: lecturer };
  const state = { lectures: [conflicting], tutorials: [], electives: [], offerings: [newOffering, existingOffering], majors, rooms };
  let result = reviewDuplication(batch, state, [user], []);
  assert.deepEqual(result.issues.map((row) => row.kind).sort(), ['INSTRUCTOR', 'ROOM']);
  assert.ok(result.issues.every((row) => row.meetingId === layouts.meetings[0].id && row.weekPattern === 'EVERY_WEEK'));
  const moved = { ...batch, meetings: [{ ...batch.meetings[0], day: 'tuesday', room: room2 }, batch.meetings[1]] };
  result = reviewDuplication(moved, state, [user, { isActive: true, role: 'normal_student', major, currentSemester: 1 }], []);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.core.map((row) => row.plannedStudentCount), [1, 1]);
  assert.ok(result.core.every((row) => row.publicationStatus === 'draft'));
  result = reviewDuplication({ ...moved, meetings: [] }, state, [user], []);
  assert.ok(result.issues.some((issue) => issue.message.includes('restore the copied layout')));
  const many = Array.from({ length: 9 }, () => ({ isActive: true, role: 'normal_student', major, currentSemester: 1 }));
  assert.ok(reviewDuplication(moved, state, [user, ...many], []).issues.some((issue) => issue.kind === 'CAPACITY'));

  const alternatingCourse = { ...sourceCourse, lectureHours: 1 };
  const current = { ...existingOffering, course: { ...existingOffering.course, lectureHours: 1 } };
  conflicting.saturday[0].oddWeeks = conflicting.saturday[0].everyWeek;
  conflicting.saturday[0].everyWeek = null;
  const alternating = { ...batch, meetings: [{ ...batch.meetings[0], weekPattern: 'EVEN_WEEKS' }, batch.meetings[1]] };
  assert.deepEqual(reviewDuplication(alternating, { ...state, offerings: [{ ...newOffering, course: alternatingCourse }, current] }, [user], []).issues, []);
  alternating.meetings[0].weekPattern = 'ODD_WEEKS';
  assert.ok(reviewDuplication(alternating, { ...state, offerings: [{ ...newOffering, course: alternatingCourse }, current] }, [user], []).issues.some((issue) => issue.kind === 'ROOM'));
});

function query(value) {
  return { select() { return this; }, lean() { return this; }, session() { return this; }, populate() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } };
}
async function call(handler, request) {
  const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; } };
  await handler(request, response, (error) => { throw error; });
  return response;
}

test('queue, process, repair and publish are separate; a fresh clash blocks writes under the publication lock', async (t) => {
  const sourceTerm = { _id: source, name: 'Summer Round 2 2026', termEnd: new Date('2026-08-20') };
  const targetTerm = { _id: target, name: 'Winter 2026', termStart: new Date('2026-09-20') };
  const sourceState = sourceSchedules();
  const duplicate = { _id: id(16), course: otherCourse, instructors: roster };
  const locked = [];
  const offeringDocs = [];
  const templateDocs = [];
  const targetTemplates = [];
  const batches = [];
  const session = { withTransaction: (work) => work(), endSession: async () => {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  for (const model of [CourseOffering, OfferingTermLock, OfferingDuplication]) t.mock.method(model, 'init', async () => model);
  t.mock.method(OfferingTermLock, 'updateOne', async (filter, change) => { if (change.$inc) locked.push(String(filter._id)); });
  t.mock.method(AcademicTerm, 'findOne', ({ name }) => query(name === sourceTerm.name ? sourceTerm : null));
  t.mock.method(AcademicTerm, 'findById', (value) => query(String(value) === target ? targetTerm : sourceTerm));
  t.mock.method(OfferingDuplication, 'findOne', () => query(batches[0] ?? null));
  t.mock.method(OfferingDuplication, 'findById', () => query(batches[0] ?? null));
  t.mock.method(OfferingDuplication.prototype, 'save', async function () {
    await this.validate();
    if (!batches.length) batches.push(this);
    return this;
  });
  // Process reads raw course IDs from the target list, while review reads populated courses.
  t.mock.method(CourseOffering, 'find', ({ term }) => {
    if (String(term) === source) return query([sourceOffering, duplicate]);
    const raw = [...offeringDocs, { ...existingOffering, course: otherCourse._id }];
    const projected = raw.map((row) => ({ ...(row.toObject?.() ?? row),
      course: String(row.course) === sourceCourse._id ? sourceCourse : otherCourse }));
    return { ...query(raw), populate: () => query(projected) };
  });
  t.mock.method(CourseOffering, 'findOne', () => query(offeringDocs[0]));
  t.mock.method(CourseOffering.prototype, 'save', async function () {
    await this.validate();
    if (!offeringDocs.includes(this)) offeringDocs.push(this);
    return this;
  });
  for (const [model, key] of [[Lecture, 'lectures'], [Tutorial, 'tutorials'], [Elective, 'electives']]) {
    t.mock.method(model, 'find', ({ academicTerm }) => query(String(academicTerm) === source ? sourceState[key]
      : model === Lecture ? targetTemplates : []));
    t.mock.method(model.prototype, 'save', async function () { await this.validate(); templateDocs.push(this); });
  }
  for (const [model, rows] of [[Room, rooms], [Major, majors], [User, [user]], [StudentSchedule, []], [DraftSchedule, []]]) {
    t.mock.method(model, 'find', () => query(rows));
  }
  let response = await call(queueDuplication, { body: { sourceAcademicYear: '2025/2026', sourceSeason: 'Summer Round 2', targetTermId: target } });
  assert.equal(response.statusCode, 201);
  const params = { id: response.body.batch.id };
  assert.equal(offeringDocs.length, 0);
  response = await call(processDuplication, { params });
  assert.equal(response.body.batch.status, 'REVIEW');
  assert.deepEqual(response.body.batch.skipped, [{ code: 'CSEN102', reason: 'Already offered in the target term' }]);
  assert.equal(offeringDocs[0].publicationStatus, 'draft');
  assert.ok(locked.includes(source) && locked.includes(target));
  await call(processDuplication, { params });
  assert.equal(offeringDocs.length, 1);
  assert.equal(templateDocs.length, 0);

  const conflict = { ...cohort, ...emptyDays(), academicTerm: target, semesterNumber: 3 };
  conflict.saturday[0].everyWeek = { courseOffering: existingOffering._id, componentType: 'LECTURE', room, instructor: lecturer };
  targetTemplates.push(conflict);
  response = await call(publishDuplication, { params, body: { expectedRevision: 1 } });
  assert.equal(response.statusCode, 409);
  assert.ok(response.body.batch.issues.some((row) => row.kind === 'ROOM'));
  assert.equal(offeringDocs[0].publicationStatus, 'draft');
  assert.equal(templateDocs.length, 0);

  const meetingId = response.body.batch.meetings.find((row) => row.componentType === 'LECTURE').id;
  response = await call(editDuplication, { params, body: { expectedRevision: 1,
    change: { type: 'EDIT_MEETING', meetingId, day: 'monday', slot: 1, weekPattern: 'EVERY_WEEK', room: room2, instructorId: teacher } } });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.batch.issues, []);
  response = await call(publishDuplication, { params, body: { expectedRevision: 2 } });
  assert.equal(response.body.batch.status, 'PUBLISHED');
  assert.equal(offeringDocs[0].publicationStatus, 'published');
  assert.equal(offeringDocs[0].duplicationBatch, undefined);
  assert.equal(templateDocs.length, 2);
  assert.equal(templateDocs[0].monday[0].everyWeek.room.toString(), room2);
  await call(publishDuplication, { params, body: { expectedRevision: 2 } });
  assert.equal(templateDocs.length, 2);
});

test('elective blocks preserve shared positions and alternative resources in an empty target', async () => {
  const state = sourceSchedules();
  for (const group of [...state.lectures, ...state.tutorials]) group.semesterNumber = 9;
  const coreCourse = { ...sourceCourse, recommendedSemesters: [{ major, semester: 9 }] };
  const electiveCourse = { ...coreCourse, _id: id(32), code: 'ELCT901', courseType: 'ELECTIVE' };
  state.offerings = [{ ...sourceOffering, course: coreCourse },
    { ...sourceOffering, _id: id(18), course: electiveCourse, electiveBlock: 1 }];
  state.electives = [{ ...cohort, academicTerm: source, semesterNumber: 9, tutorialNumber: 1, publicationStatus: 'published',
    blocks: [{ blockNumber: 1, lecture: { day: 'tuesday', slot: 2 }, tutorial: { day: 'wednesday', slot: 3 },
      options: [{ courseOffering: id(18), lecture: { room, instructorId: teacher },
        tutorial: { room: tutorialRoom, instructorId: teacher } }] }] }];
  const mapping = new Map([[sourceOffering._id, id(24)], [id(18), id(25)]]);
  const layouts = copyDuplicationLayouts(state, mapping);
  const offerings = state.offerings.map((row) => ({ ...row, _id: mapping.get(row._id), term: target, publicationStatus: 'draft' }));
  const reviewState = { lectures: [], tutorials: [], electives: [], rooms, offerings,
    majors: [{ ...majors[0], requiredElectivesBySemester: [{ semester: 9, count: 1 }] }] };
  const batch = { ...layouts, target, created: offerings.map((row) => ({ offeringId: row._id, code: row.course.code })) };
  const result = reviewDuplication(batch, reviewState, [user], []);
  assert.deepEqual(result.issues, []);
  assert.equal(result.electives.length, 1);
  const elective = new Elective(result.electives[0]);
  await elective.validate();
  assert.equal(elective.publicationStatus, 'draft');
  assert.deepEqual(elective.blocks[0].lecture.toObject(), { day: 'tuesday', slot: 2 });
  assert.equal(String(elective.blocks[0].options[0].courseOffering), id(25));

  const unavailable = reviewDuplication(batch, reviewState, [{ ...user, isActive: false }], []);
  assert.ok(unavailable.issues.some((issue) => issue.kind === 'INSTRUCTOR'));
  const protectedCohort = reviewDuplication(batch, reviewState, [user], [{ major, semesterNumber: 9 }]);
  assert.ok(protectedCohort.issues.some((issue) => issue.kind === 'COHORT'));
});

import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import Room from '../models/roomModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import User, { ROLES } from '../models/userModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import StandardScheduleTemplate from '../models/standardScheduleTemplateModel.js';
import Schedule from '../models/scheduleModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import RemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import SwapRequest from '../models/swapRequestModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import { registerOfferingReferenceModels, offeringReferenceBlocker } from '../config/offeringReferences.js';
import { assertScheduledCourseChangeAllowed } from '../config/generatedScheduleReferences.js';
import { generateTemplates, editTemplate, getTemplate, listTemplates, deleteCohortTemplates } from '../controllers/generatedScheduleTemplateService.js';
import { generatedTemplateRoutes } from '../routes/generatedScheduleTemplateRoutes.js';
import assignmentRoutes from '../routes/standardScheduleAssignmentRoutes.js';
import { assignCohort, listCohortAssignments, unassignCohort } from '../controllers/generatedScheduleAssignmentService.js';
import { getMyProfile } from '../controllers/userController.js';
import { archiveCourse, updateCourse } from '../controllers/courseController.js';
import { importCourses } from '../controllers/courseImportController.js';
import { setOfferingPublication } from '../controllers/courseOfferingPublicationController.js';
import { updateCourseOffering } from '../controllers/courseOfferingController.js';
import { DAY_FIELDS, INSTRUCTOR_CATEGORY, flattenTemplate, validateTimetables, idOf, emptyDays } from '../config/generatedTimetable.js';
import { CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { templateMeetings } from '../config/advisingSeats.js';

registerOfferingReferenceModels({ scheduleModel: Schedule, templateModel: StandardScheduleTemplate });
const id = () => String(new mongoose.Types.ObjectId());
const query = (value, populate) => ({
  select() { return this; }, populate(...args) { if (populate) value = populate(value, ...args); return this; }, sort() { return this; }, session() { return this; }, lean() { return this; },
  then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
});
function response() {
  return { statusCode: 200, status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }, end() { this.ended = true; return this; } };
}
const unexpected = (error) => { throw error; };
function matches(document, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some((option) => matches(document, option));
    if (value?.$ne !== undefined) return idOf(document[key]) !== idOf(value.$ne);
    const values = Array.isArray(document[key]) ? document[key] : [document[key]];
    return values.some((entry) => value?.$in ? value.$in.some((candidate) => idOf(candidate) === idOf(entry)) : idOf(value) === idOf(entry));
  });
}

function fixture(t, studentCount = 25) {
  t.mock.method(DraftSchedule, 'find', () => query(state.drafts));
  t.mock.method(DraftSchedule, 'exists', () => query(state.drafts.find((row) => row.selectedMeetings?.length) ?? null));
  t.mock.method(ElectiveSchedule, 'find', () => query([]));
  t.mock.method(ElectiveSchedule, 'exists', () => query(null));
  t.mock.method(ElectiveSchedule, 'deleteMany', async () => ({ deletedCount: 0 }));
  t.mock.method(ElectiveDeclaration, 'find', () => query([]));
  t.mock.method(ElectiveDeclaration, 'exists', () => query(null));
  const cohort = { academicTerm: id(), major: id(), semesterNumber: 1 };
  const term = { _id: cohort.academicTerm, name: 'Winter 2027', termStart: new Date('2027-09-01Z'), termEnd: new Date('2028-01-15Z'), isArchived: false, isActive: true };
  const major = { _id: cohort.major, name: 'Computer Science and Engineering' };
  const course = { _id: id(), code: 'CSEN101', name: 'Programming', courseType: 'CORE', lectureHours: 2, tutorialHours: 2, labHours: 1,
    majors: [cohort.major], recommendedSemesters: [{ major: cohort.major, semester: 1 }], prerequisites: [], isArchived: false };
  const offerings = [{ _id: id(), term: cohort.academicTerm, course, publicationStatus: 'published',
    instructors: Object.values(INSTRUCTOR_CATEGORY).map((instructorType) => ({ name: instructorType, instructorType })) }];
  const rooms = ['LECTURE', 'TUTORIAL', 'LAB'].flatMap((roomType) => [1, 2].map((number) => ({ _id: id(), roomType, roomLocation: `${roomType}${number}` })));
  const users = Array.from({ length: studentCount }, (_, index) => ({ _id: id(), studentId: `73-${String(index + 1).padStart(4, '0')}`,
    fullName: `Student ${index + 1}`, email: `student${index + 1}@student.guc.edu.eg`,
    role: 'normal_student', gpa: null, academicStanding: 'Good Standing', isActive: true, major: cohort.major, currentSemester: 1 }));
  const majors = [major];
  const lectures = new Map(); const tutorials = new Map();
  const state = { failOnWrite: 0, writes: 0, failOnDelete: null, failOnPublish: null, publicationWrites: 0, assignments: [], drafts: [] };
  const session = { endSession: t.mock.fn(async () => {}), withTransaction: t.mock.fn(async (work, options) => {
    assert.equal(options.readConcern.level, 'snapshot');
    assert.equal(options.writeConcern.w, 'majority');
    const before = [new Map(lectures), new Map(tutorials), [...state.assignments]];
    try { return await work(); }
    catch (error) {
      lectures.clear(); tutorials.clear();
      for (const [key, value] of before[0]) lectures.set(key, value);
      for (const [key, value] of before[1]) tutorials.set(key, value);
      state.assignments.splice(0, state.assignments.length, ...before[2]);
      throw error;
    }
  }) };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(OfferingTermLock, 'init', async () => {});
  const locks = t.mock.method(OfferingTermLock, 'updateOne', async (filter, update, options) => {
    if (update.$inc) assert.equal(options.session, session);
    return { matchedCount: 1 };
  });
  for (const [Model, store] of [[Lecture, lectures], [Tutorial, tutorials]]) {
    t.mock.method(Model, 'init', async () => {});
    t.mock.method(Model, 'find', (filter) => query([...store.values()].filter((entry) => matches(entry, filter)).map((entry) => Model.hydrate(entry))));
    t.mock.method(Model, 'findById', (key) => query(store.has(idOf(key)) ? Model.hydrate(store.get(idOf(key))) : null));
    t.mock.method(Model, 'exists', (filter) => query([...store.values()].find((entry) => matches(entry, filter)) ?? null));
    t.mock.method(Model, 'updateMany', async (filter, update, { session: activeSession, runValidators }) => {
      assert.equal(activeSession, session);
      assert.equal(runValidators, true);
      if (state.failOnPublish === Model.modelName) throw new Error('Simulated publication failure');
      let matchedCount = 0;
      for (const [key, value] of store) if (matches(value, filter)) {
        store.set(key, { ...value, ...update.$set, __v: (value.__v ?? 0) + update.$inc.__v });
        matchedCount += 1;
      }
      state.publicationWrites += matchedCount;
      return { matchedCount, modifiedCount: matchedCount };
    });
    t.mock.method(Model, 'deleteMany', async (filter, { session: activeSession }) => {
      assert.equal(activeSession, session);
      if (state.failOnDelete === Model.modelName) throw new Error('Simulated delete failure');
      let deletedCount = 0;
      for (const [key, value] of store) if (matches(value, filter)) {
        store.delete(key);
        deletedCount += 1;
      }
      return { deletedCount };
    });
    t.mock.method(Model.prototype, 'save', async function ({ session: activeSession }) {
      assert.equal(activeSession, session);
      await this.validate();
      state.writes += 1;
      if (state.writes === state.failOnWrite) throw new Error('Simulated write failure');
      store.set(idOf(this), this.toObject());
      return this;
    });
  }
  t.mock.method(AcademicTerm, 'findById', (key) => query(idOf(key) === term._id ? term : null));
  t.mock.method(Major, 'find', () => query(majors));
  t.mock.method(Major, 'exists', (filter) => query(majors.find((entry) => matches(entry, filter)) ?? null));
  t.mock.method(Major, 'findById', (key) => query(majors.find((entry) => idOf(entry) === idOf(key)) ?? null));
  t.mock.method(Room, 'find', () => query(rooms));
  const count = t.mock.method(User, 'countDocuments', (filter) => query(users.filter((entry) => matches(entry, filter)).length));
  t.mock.method(User, 'findOneAndUpdate', (filter) => query(users.find((row) => idOf(row) === idOf(filter._id))));
  t.mock.method(User, 'updateMany', async (filter, update, { session: activeSession, timestamps }) => {
    assert.equal(activeSession, session);
    assert.equal(timestamps, false);
    const selected = users.filter((row) => matches(row, filter));
    for (const row of selected) row.__v = (row.__v ?? 0) + update.$inc.__v;
    return { matchedCount: selected.length };
  });
  t.mock.method(User, 'updateOne', async (filter, update) => { Object.assign(users.find((row) => idOf(row) === idOf(filter._id)), update.$set); return { matchedCount: 1 }; });
  t.mock.method(AcademicTerm, 'find', () => query([term]));
  t.mock.method(AcademicRecord, 'find', () => query([]));
  t.mock.method(PrerequisiteApproval, 'find', () => query([]));
  t.mock.method(Course, 'find', () => query([course]));
  t.mock.method(User, 'find', (filter) => query(users.filter((entry) => matches(entry, filter))));
  t.mock.method(CourseOffering, 'find', (filter) => query(offerings.filter((entry) => matches(entry, filter))));
  t.mock.method(CourseOffering, 'findById', (key) => query(offerings.find((entry) => entry._id === idOf(key)) ?? null));
  t.mock.method(Course, 'findById', () => query(course));
  t.mock.method(StandardScheduleTemplate, 'exists', () => query(null));
  t.mock.method(Schedule, 'exists', () => query(null));
  t.mock.method(StudentSchedule, 'exists', (filter) => query(state.assignments.find((entry) => matches(entry, filter)) ?? null));
  t.mock.method(StudentSchedule, 'init', async () => {});
  t.mock.method(StudentSchedule, 'findOne', (filter) => query(state.assignments.find((entry) => matches(entry, filter)) ?? null));
  t.mock.method(StudentSchedule, 'find', (filter) => query(state.assignments.filter((entry) => matches(entry, filter)).map((entry) => ({ ...entry })),
    (entries) => entries.map((entry) => ({ ...entry, student: users.find((user) => idOf(user) === idOf(entry.student)) ?? null }))));
  t.mock.method(StudentSchedule.prototype, 'save', async function ({ session: activeSession }) {
    assert.equal(activeSession, session);
    await this.validate();
    state.writes += 1;
    if (state.writes === state.failOnWrite) throw new Error('Simulated write failure');
    assert.ok(!state.assignments.some((entry) => idOf(entry.student) === idOf(this.student) && idOf(entry.academicTerm) === idOf(this.academicTerm)), 'Unique student/term index');
    state.assignments.push(this.toObject());
    return this;
  });
  t.mock.method(StudentSchedule, 'insertMany', async (documents, options) => {
    assert.equal(options.ordered, true);
    for (const document of documents) await document.validate();
    for (const document of documents) await document.save(options);
    return documents;
  });
  t.mock.method(StudentSchedule, 'deleteMany', async (filter, { session: activeSession }) => {
    assert.equal(activeSession, session);
    const removed = state.assignments.filter((entry) => matches(entry, filter));
    state.assignments.splice(0, state.assignments.length, ...state.assignments.filter((entry) => !matches(entry, filter)));
    if (state.failOnDelete === StudentSchedule.modelName) throw new Error('Simulated assignment deletion failure');
    return { deletedCount: removed.length };
  });
  return { cohort, term, major, course, offerings, rooms, users, majors, lectures, tutorials, state, session, locks, count };
}

test('normal cohort assignment respects physical seats already reserved by advising drafts', async (t) => {
  const f = fixture(t, 2);
  await generateTemplates('LECTURE', f.cohort); await generateTemplates('TUTORIAL', f.cohort);
  const [meeting] = templateMeetings({ lectures: [...f.lectures.values()], tutorials: [...f.tutorials.values()], offerings: f.offerings });
  for (let n = 0; n < 20; n++) f.state.drafts.push({ _id: id(), academicTerm: f.cohort.academicTerm, student: id(),
    selectedMeetings: [{ slotId: meeting.slotId, offeringId: f.offerings[0]._id }] });
  await assert.rejects(assignCohort(f.cohort), (error) => error.status === 409);
  assert.equal(f.state.assignments.length, 0, 'the entire cohort transaction rolls back when no physical seats remain');
  f.state.drafts.splice(0, 2);
  assert.equal((await assignCohort(f.cohort)).assignedCount, 2);
});

test('generation counts both active student roles and balances lecture/tutorial/lab sizes', async (t) => {
  const f = fixture(t, 20);
  f.users.push(...Array.from({ length: 5 }, () => ({ ...f.users[0], _id: id(), role: 'advising_student' })));
  f.users.push(...ROLES.filter((role) => !['normal_student', 'advising_student'].includes(role))
    .map((role) => ({ ...f.users[0], _id: id(), role })));
  for (const role of ['normal_student', 'advising_student']) {
    f.users.push(...[
      { ...f.users[0], role, isActive: false },
      { ...f.users[0], role, major: id() },
      { ...f.users[0], role, currentSemester: 2 },
    ]);
  }
  const result = await generateTemplates('LECTURE', f.cohort);
  assert.equal(result.studentCount, 25);
  assert.equal(result.groupCount, 2);
  assert.deepEqual(result.templates.map((entry) => entry.plannedStudentCount), [13, 12]);
  assert.deepEqual(result.capacities, { LECTURE: 20, TUTORIAL: 10, LAB: 10 });
  assert.equal(f.tutorials.size, 0, 'Lecture generation must not generate subgroup templates');
  assert.deepEqual(f.count.mock.calls[0].arguments[0], { role: { $in: ['normal_student', 'advising_student'] }, isActive: true, major: f.cohort.major, currentSemester: 1 });
  const subdivisions = await generateTemplates('TUTORIAL', f.cohort);
  assert.equal(subdivisions.studentCount, 25);
  assert.equal(subdivisions.subgroupCount, 4);
  assert.equal(subdivisions.templates.length, 4);
  for (const groupNumber of [1, 2]) {
    const selected = subdivisions.templates.filter((entry) => entry.groupNumber === groupNumber);
    assert.equal(selected.length, 2);
    assert.equal(selected.reduce((sum, entry) => sum + entry.plannedStudentCount, 0), groupNumber === 1 ? 13 : 12);
    assert.ok(selected.every((entry) => entry.plannedStudentCount <= 8));
    for (const template of selected) {
      assert.equal(template.componentType, undefined);
      assert.deepEqual(flattenTemplate(template).map((entry) => entry.componentType).sort(), ['LAB', 'TUTORIAL']);
      assert.deepEqual(flattenTemplate({ ...template, ...template.combinedSchedule }).map((entry) => entry.componentType).sort(), ['LAB', 'LECTURE', 'TUTORIAL']);
      const stored = f.tutorials.get(idOf(template));
      assert.equal(stored.combinedSchedule, undefined);
      assert.ok(flattenTemplate(stored).every((entry) => entry.componentType !== 'LECTURE'));
    }
  }
  validateTimetables([...f.lectures.values(), ...f.tutorials.values()], f.offerings, f.rooms);
  const lockIds = f.locks.mock.calls.filter((call) => call.arguments[1].$inc).map((call) => call.arguments[0]._id);
  assert.deepEqual(lockIds, [CURRICULUM_LOCK_ID, f.cohort.academicTerm, CURRICULUM_LOCK_ID, f.cohort.academicTerm]);
  const detail = await getTemplate('TUTORIAL', subdivisions.templates[0]._id);
  assert.equal(flattenTemplate({ ...subdivisions.templates[0], ...detail.combinedSchedule }).length, 3);
  const listed = await listTemplates('LECTURE', f.cohort);
  assert.equal(listed.templates.length, 2);
  const finalSchedules = await listTemplates('TUTORIAL', f.cohort);
  assert.equal(finalSchedules.templates.length, 4);
  for (const template of finalSchedules.templates) {
    assert.equal(flattenTemplate({ ...template, ...template.combinedSchedule }).length, 3);
  }
});

test('generation handles an advising-only cohort, rejects duplicates and never changes student records', async (t) => {
  const f = fixture(t, 5);
  for (const user of f.users) user.role = 'advising_student';
  const studentsBefore = JSON.stringify(f.users);
  const lectures = await generateTemplates('LECTURE', f.cohort);
  assert.equal(lectures.templates[0].plannedStudentCount, 5);
  const tutorials = await generateTemplates('TUTORIAL', f.cohort);
  assert.equal(tutorials.subgroupCount, 1);
  const before = JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]);
  const writes = f.state.writes;
  for (const kind of ['LECTURE', 'TUTORIAL']) await assert.rejects(generateTemplates(kind, f.cohort), (error) => error.status === 409 && error.code === 'TEMPLATES_EXIST');
  assert.equal(f.state.writes, writes);
  assert.equal(JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]), before);
  assert.equal(JSON.stringify(f.users), studentsBefore);
});

test('inactive-term templates remain readable but generation, editing and deletion require the active term', async (t) => {
  const f = fixture(t, 1);
  const lectures = await generateTemplates('LECTURE', f.cohort);
  const tutorials = await generateTemplates('TUTORIAL', f.cohort);
  const before = JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]);
  f.term.isActive = false;
  for (const kind of ['LECTURE', 'TUTORIAL']) {
    const template = kind === 'LECTURE' ? lectures.templates[0] : tutorials.templates[0];
    assert.equal((await listTemplates(kind, f.cohort)).templates.length, 1);
    assert.equal(idOf((await getTemplate(kind, template._id)).template), idOf(template));
    await assert.rejects(generateTemplates(kind, f.cohort), (error) => error.code === 'ACTIVE_TERM_REQUIRED');
    await assert.rejects(editTemplate(kind, template._id, {}), (error) => error.code === 'ACTIVE_TERM_REQUIRED');
  }
  await assert.rejects(deleteCohortTemplates(f.cohort), (error) => error.code === 'ACTIVE_TERM_REQUIRED');
  assert.equal(JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]), before);
});

test('final schedule reads follow parent lecture edits without duplicating stored lecture meetings', async (t) => {
  const f = fixture(t, 1);
  const lectures = await generateTemplates('LECTURE', f.cohort);
  const tutorials = await generateTemplates('TUTORIAL', f.cohort);
  const lecture = lectures.templates[0]; const tutorial = tutorials.templates[0];
  const storedBefore = JSON.stringify([...f.tutorials.values()]);
  const occupied = flattenTemplate({ ...tutorial, ...tutorial.combinedSchedule });
  const destination = DAY_FIELDS.flatMap((day) => [1, 2, 3, 4, 5].map((slot) => ({ day, slot })))
    .find((cell) => !occupied.some((entry) => entry.day === cell.day && entry.slot === cell.slot));
  const meeting = flattenTemplate(lecture)[0];
  const changes = emptyDays();
  changes[destination.day][destination.slot - 1].everyWeek = lecture[meeting.day][meeting.slot - 1].everyWeek;
  await editTemplate('LECTURE', lecture._id, changes);
  assert.equal(JSON.stringify([...f.tutorials.values()]), storedBefore);
  const detail = await getTemplate('TUTORIAL', tutorial._id);
  const listed = (await listTemplates('TUTORIAL', f.cohort)).templates[0];
  for (const combined of [detail.combinedSchedule, listed.combinedSchedule]) {
    assert.equal(combined[destination.day][destination.slot - 1].everyWeek.componentType, 'LECTURE');
    assert.equal(combined[meeting.day][meeting.slot - 1].everyWeek, null);
    assert.deepEqual(flattenTemplate({ ...tutorial, ...combined }).map((entry) => entry.componentType).sort(), ['LAB', 'LECTURE', 'TUTORIAL']);
  }
});

test('cohort deletion removes both template collections, preserves other cohorts and permits regeneration', async (t) => {
  const f = fixture(t);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  const other = { ...f.cohort, major: id(), semesterNumber: 3 };
  f.majors.push({ _id: other.major });
  f.users.push({ ...f.users[0], major: other.major, currentSemester: other.semesterNumber });
  f.offerings.push({ ...f.offerings[0], _id: id(), course: { ...f.course, _id: id(), code: 'DMET301', majors: [other.major],
    recommendedSemesters: [{ major: other.major, semester: other.semesterNumber }] } });
  await generateTemplates('LECTURE', other);
  await generateTemplates('TUTORIAL', other);
  f.state.assignments.push({ ...other, student: id() });
  const historicalTerm = id();
  for (const store of [f.lectures, f.tutorials]) {
    const copy = { ...structuredClone(store.values().next().value), _id: id(), academicTerm: historicalTerm };
    store.set(copy._id, copy);
  }
  const remaining = [f.lectures, f.tutorials].map((store) => JSON.stringify([...store.values()].filter((entry) => !matches(entry, f.cohort))));
  assert.deepEqual(await deleteCohortTemplates(f.cohort), { deletedLectureTemplates: 2, deletedTutorialTemplates: 4, deletedElectiveSchedules: 0 });
  for (const [index, store] of [f.lectures, f.tutorials].entries()) assert.equal(JSON.stringify([...store.values()]), remaining[index]);
  assert.deepEqual(await deleteCohortTemplates(f.cohort), { deletedLectureTemplates: 0, deletedTutorialTemplates: 0, deletedElectiveSchedules: 0 });
  assert.equal((await generateTemplates('LECTURE', f.cohort)).groupCount, 2);
  assert.equal((await generateTemplates('TUTORIAL', f.cohort)).subgroupCount, 4);
  assert.equal(f.state.assignments.length, 1);
});

test('cohort deletion protects assigned students and rolls back both collections when deletion fails', async (t) => {
  const f = fixture(t);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  const before = JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]);
  f.state.assignments.push({ ...f.cohort, student: id() });
  await assert.rejects(deleteCohortTemplates(f.cohort), (error) => error.code === 'STUDENT_SCHEDULE_REFERENCED');
  assert.equal(JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]), before);
  f.state.assignments.length = 0;
  f.state.failOnDelete = Lecture.modelName;
  await assert.rejects(deleteCohortTemplates(f.cohort), /Simulated delete failure/);
  assert.equal(JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]), before);
});

test('80 normal students generate five lecture groups and ten combined subgroup schedules with 20% reserved', async (t) => {
  const f = fixture(t, 80);
  f.offerings[0].instructors.push({ name: 'Second Tutorial Assistant', instructorType: 'TA Tutorial' });
  const lectures = await generateTemplates('LECTURE', f.cohort);
  assert.deepEqual(lectures.templates.map((entry) => entry.plannedStudentCount), [16, 16, 16, 16, 16]);
  assert.deepEqual(lectures.normalCapacities, { LECTURE: 16, TUTORIAL: 8, LAB: 8 });
  const tutorials = await generateTemplates('TUTORIAL', f.cohort);
  assert.equal(tutorials.subgroupCount, 10);
  assert.equal(tutorials.templates.length, 10);
  for (const groupNumber of [1, 2, 3, 4, 5]) {
    const selected = tutorials.templates.filter((entry) => entry.groupNumber === groupNumber);
    assert.equal(selected.length, 2);
    assert.ok(selected.every((entry) => entry.plannedStudentCount === 8));
  }
  validateTimetables([...f.lectures.values(), ...f.tutorials.values()], f.offerings, f.rooms);
});

test('archived/missing term, missing major, empty student counts and unmatched offerings reject without writes', async (t) => {
  const f = fixture(t, 0);
  await assert.rejects(generateTemplates('LECTURE', f.cohort), /No active students/);
  await assert.rejects(generateTemplates('LECTURE', { ...f.cohort, academicTerm: id() }), (error) => error.status === 404);
  await assert.rejects(generateTemplates('LECTURE', { ...f.cohort, major: id() }), (error) => error.status === 404);
  f.term.isArchived = true;
  await assert.rejects(generateTemplates('LECTURE', f.cohort), /non-archived/);
  f.term.isArchived = false;
  f.offerings[0].publicationStatus = 'draft';
  await assert.rejects(generateTemplates('LECTURE', f.cohort), /No published offerings/);
  assert.equal(f.state.writes, 0);
});

test('tutorials require lectures; missing instructors and rooms never produce partial templates', async (t) => {
  const f = fixture(t);
  await assert.rejects(generateTemplates('TUTORIAL', f.cohort), (error) => error.code === 'LECTURES_REQUIRED');
  f.offerings[0].instructors = [];
  await assert.rejects(generateTemplates('LECTURE', f.cohort), /no Lecturer/);
  assert.equal(f.lectures.size, 0);
  f.offerings[0].instructors = [{ name: 'Lecturer', instructorType: 'Lecturer' }];
  f.rooms.splice(0, f.rooms.length);
  await assert.rejects(generateTemplates('LECTURE', f.cohort), /No LECTURE rooms/);
  assert.equal(f.state.writes, 0);
});

test('generation checks instructor/room availability across different major cohorts', async (t) => {
  const f = fixture(t, 1);
  const first = await generateTemplates('LECTURE', f.cohort);
  const secondCohort = { ...f.cohort, major: id() };
  f.majors.push({ _id: secondCohort.major });
  f.users.push({ ...f.users[0], major: secondCohort.major });
  f.offerings.push({ ...f.offerings[0], _id: id(), course: { ...f.course, _id: id(), code: 'DMET101', majors: [secondCohort.major], recommendedSemesters: [{ major: secondCohort.major, semester: 1 }] } });
  const second = await generateTemplates('LECTURE', secondCohort);
  const a = flattenTemplate(first.templates[0])[0]; const b = flattenTemplate(second.templates[0])[0];
  assert.ok(a.day !== b.day || a.slot !== b.slot);
  validateTimetables([...f.lectures.values()], f.offerings, f.rooms);
});

test('manual lecture edits preserve meeting counts and reject resource collisions atomically', async (t) => {
  const f = fixture(t);
  const { templates } = await generateTemplates('LECTURE', f.cohort);
  const first = templates[0]; const second = templates[1];
  const occupied = flattenTemplate(second)[0];
  const entry = flattenTemplate(first)[0];
  const days = emptyDays();
  days[occupied.day][occupied.slot - 1].everyWeek = first[entry.day][entry.slot - 1].everyWeek;
  const before = JSON.stringify([...f.lectures.values()]);
  await assert.rejects(editTemplate('LECTURE', first._id, days), /Conflicting/);
  assert.equal(JSON.stringify([...f.lectures.values()]), before);
  await assert.rejects(editTemplate('LECTURE', first._id, emptyDays()), /requires/);
  const freeDay = DAY_FIELDS.find((day) => day !== occupied.day && day !== entry.day);
  days[occupied.day][occupied.slot - 1].everyWeek = null;
  days[freeDay][0].everyWeek = first[entry.day][entry.slot - 1].everyWeek;
  const edited = await editTemplate('LECTURE', first._id, days);
  assert.equal(idOf(edited.template), idOf(first));
  assert.equal(flattenTemplate(edited.template)[0].day, freeDay);
});

test('tutorial and parent lecture edits reject subgroup collisions', async (t) => {
  const f = fixture(t, 1);
  const lectures = await generateTemplates('LECTURE', f.cohort);
  const tutorials = await generateTemplates('TUTORIAL', f.cohort);
  const lecture = lectures.templates[0];
  const tutorial = tutorials.templates[0];
  const lectureMeeting = flattenTemplate(lecture)[0];
  const tutorialMeeting = flattenTemplate(tutorial).find((entry) => entry.componentType === 'TUTORIAL');
  const days = emptyDays();
  days[lectureMeeting.day][lectureMeeting.slot - 1].everyWeek = tutorial[tutorialMeeting.day][tutorialMeeting.slot - 1].everyWeek;
  await assert.rejects(editTemplate('TUTORIAL', tutorial._id, days), /student group/);
  const lectureDays = emptyDays();
  lectureDays[tutorialMeeting.day][tutorialMeeting.slot - 1].everyWeek = lecture[lectureMeeting.day][lectureMeeting.slot - 1].everyWeek;
  await assert.rejects(editTemplate('LECTURE', lecture._id, lectureDays), /student group/);
});

test('mock transaction rolls back all generated records when a later write fails', async (t) => {
  const f = fixture(t);
  f.state.failOnWrite = 2;
  await assert.rejects(generateTemplates('LECTURE', f.cohort), /Simulated write failure/);
  assert.equal(f.state.writes, 2);
  assert.equal(f.lectures.size, 0);
  assert.equal(f.tutorials.size, 0);
  assert.equal(f.session.endSession.mock.callCount(), 1);
  f.state.failOnWrite = 0;
  await generateTemplates('LECTURE', f.cohort);
  const before = JSON.stringify([...f.lectures.values()]);
  f.state.failOnWrite = f.state.writes + 2;
  await assert.rejects(generateTemplates('TUTORIAL', f.cohort), /Simulated write failure/);
  assert.equal(f.tutorials.size, 0);
  assert.equal(JSON.stringify([...f.lectures.values()]), before);
});

test('generated references block unpublishing, draft roster edits and curriculum changes, while metadata remains editable', async (t) => {
  const f = fixture(t, 1);
  await generateTemplates('LECTURE', f.cohort);
  const offering = f.offerings[0];
  assert.match(await offeringReferenceBlocker(offering, f.session), /generated/);
  for (const changes of [{ lectureHours: 4 }, { tutorialHours: 3 }, { labHours: 2 }, { majors: [] }, { recommendedSemesters: [] }, { isArchived: true }]) {
    await assert.rejects(assertScheduledCourseChangeAllowed(f.course, changes, f.session), (error) => error.code === 'COURSE_SCHEDULE_REFERENCED');
  }
  await assertScheduledCourseChangeAllowed(f.course, { name: 'Renamed', code: 'CSEN102', prerequisites: [id()] }, f.session);
  await assertScheduledCourseChangeAllowed(f.course, { ...f.course }, f.session);
  const unpublished = response();
  await setOfferingPublication({ params: { id: offering._id }, body: { status: 'UNPUBLISHED' } }, unpublished, unexpected);
  assert.equal(unpublished.statusCode, 409);
  assert.equal(offering.publicationStatus, 'published');
  offering.publicationStatus = 'draft';
  const roster = response();
  await updateCourseOffering({ params: { id: offering._id }, body: { instructors: offering.instructors } }, roster, unexpected);
  assert.equal(roster.statusCode, 409);
});

test('publishing an additional cohort course is blocked after generation', async (t) => {
  const f = fixture(t, 1);
  await generateTemplates('LECTURE', f.cohort);
  const extra = { ...f.offerings[0], _id: id(), publicationStatus: 'draft' };
  f.offerings.push(extra);
  const res = response();
  await setOfferingPublication({ params: { id: extra._id }, body: { status: 'PUBLISHED' } }, res, unexpected);
  assert.equal(res.statusCode, 409);
  assert.equal(extra.publicationStatus, 'draft');
});

test('course update endpoint blocks scheduled hour changes and still permits metadata edits', async (t) => {
  const f = fixture(t, 1);
  await generateTemplates('LECTURE', f.cohort);
  let saved = new Course(f.course);
  t.mock.method(Course, 'findOne', () => query(new Course(saved.toObject())));
  t.mock.method(Course, 'findById', () => query(saved));
  t.mock.method(Major, 'find', () => query([f.major]));
  const save = t.mock.method(Course.prototype, 'save', async function ({ session }) {
    assert.equal(session, f.session);
    await this.validate();
    saved = this;
    return this;
  });
  const blocked = response();
  await updateCourse({ params: { id: f.course._id }, body: { lectureHours: 4 } }, blocked, unexpected);
  assert.equal(blocked.statusCode, 409);
  assert.equal(save.mock.callCount(), 0);
  const edited = response();
  await updateCourse({ params: { id: f.course._id }, body: { name: 'New name' } }, edited, unexpected);
  assert.equal(edited.statusCode, 200);
  assert.equal(edited.body.course.name, 'New name');
  assert.equal(save.mock.callCount(), 1);
});

test('course archive and normalized CSV import reject scheduled curriculum changes before any course writes', async (t) => {
  const f = fixture(t, 1);
  await generateTemplates('LECTURE', f.cohort);
  t.mock.method(Course, 'findOne', async () => f.course);
  const cleanup = t.mock.method(Course, 'updateMany', async () => { throw new Error('Unexpected write'); });
  const archive = response();
  await archiveCourse({ params: { id: f.course._id } }, archive, unexpected);
  assert.equal(archive.statusCode, 409);
  assert.equal(f.course.isArchived, false);
  assert.equal(cleanup.mock.callCount(), 0);
  t.mock.method(Course, 'find', () => query([f.course]));
  t.mock.method(Major, 'find', () => query([f.major]));
  const csv = `Semester,Major,Name,Code,LectureHours,TutorialHours,LabHours,Type\n1,${f.major.name},Programming,CSEN101,4,2,1,CORE\n`;
  const boundary = 'unit-test-boundary';
  const body = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="courses.csv"\r\n\r\n${csv}\r\n--${boundary}--\r\n`);
  const imported = response();
  await importCourses({ body, get: () => `multipart/form-data; boundary=${boundary}` }, imported, unexpected);
  assert.equal(imported.statusCode, 400);
  assert.equal(imported.body.rowErrors[0].row, 2);
  assert.match(imported.body.rowErrors[0].message, /generated schedules/);
  assert.equal(f.course.lectureHours, 2);
});

test('both template APIs require active authenticated coordinators and reject malformed edits', async (t) => {
  const f = fixture(t, 1);
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'unit-test-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  let user;
  t.mock.method(User, 'findById', () => query(user));
  const userId = id();
  const token = jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET);
  async function request(router, method, url, role, body = {}, authenticated = true, queryValues = {}) {
    user = { _id: userId, isActive: true, role, tokenVersion: 0 };
    return new Promise((resolve, reject) => {
      const res = response();
      res.json = function (result) { this.body = result; resolve(this); return this; };
      const req = { method, url, body, query: queryValues, get: () => authenticated ? `Bearer ${token}` : '' };
      router.handle(req, res, (error) => error ? reject(error) : resolve({ statusCode: 404 }));
    });
  }
  for (const kind of ['LECTURE', 'TUTORIAL']) {
    const router = generatedTemplateRoutes(kind);
    const endpoints = [['POST', '/generate'], ['GET', '/'], ['GET', '/bad'], ['PATCH', '/bad']];
    if (kind === 'LECTURE') endpoints.push(['DELETE', '/cohort']);
    for (const [method, url] of endpoints) {
      assert.equal((await request(router, method, url, 'coordinator', {}, false)).statusCode, 401);
      for (const role of ROLES.filter((role) => role !== 'coordinator')) assert.equal((await request(router, method, url, role)).statusCode, 403);
      assert.equal((await request(router, method, url, 'coordinator')).statusCode, 400);
    }
    for (const body of [{ groupNumber: 2 }, { publicationStatus: 'draft' }, { friday: [] }, { monday: [] }, { monday: [null, null, null, null, null] }, { offeringIds: [] }]) {
      assert.equal((await request(router, 'PATCH', `/${id()}`, 'coordinator', body)).statusCode, 400);
    }
    if (kind === 'LECTURE') {
      const query = { academicTermId: f.cohort.academicTerm, majorId: f.cohort.major, semesterNumber: 1 };
      const deleted = await request(router, 'DELETE', '/cohort', 'coordinator', {}, true, query);
      assert.equal(deleted.statusCode, 200);
      assert.deepEqual(deleted.body, { deletedLectureTemplates: 0, deletedTutorialTemplates: 0, deletedElectiveSchedules: 0 });
      assert.equal((await request(router, 'DELETE', '/cohort', 'coordinator', {}, true, { ...query, semesterNumber: 0 })).statusCode, 400);
    }
  }
});

test('student workflow follows assignment and single/cohort unassignment without changing publication', async (t) => {
  const f = fixture(t, 2);
  t.mock.method(AcademicTerm, 'findOne', () => query(f.term));
  for (const Model of [SlotChangeRequest, RemovalRequest, ExtraHoursRequest, SwapRequest, ExitExamRequest]) {
    t.mock.method(Model, 'find', () => query([]));
  }
  t.mock.method(StudentSchedule, 'find', (filter) => query(f.state.assignments.filter((entry) => matches(entry, filter))));
  const advising = { ...f.users[0], _id: id(), role: 'advising_student', populate: async () => {} };
  f.users.push(advising);
  const statusOf = async (user) => {
    const res = response();
    await getMyProfile({ user }, res);
    return { code: res.body.workflowStatus, label: res.body.workflowStatusLabel };
  };
  const unassigned = { code: 'NO_SCHEDULE_YET', label: 'No Schedule Yet' };
  const assigned = { code: 'SCHEDULE_ASSIGNED', label: 'Schedule Assigned' };
  const notStarted = { code: 'NOT_STARTED', label: 'Not Started' };
  for (const user of f.users) assert.deepEqual(await statusOf(user), user === advising ? notStarted : unassigned);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  assert.deepEqual(await statusOf(f.users[0]), unassigned, 'Generating templates is not a student assignment');
  await assignCohort(f.cohort);
  for (const user of f.users.slice(0, 2)) assert.deepEqual(await statusOf(user), assigned);
  assert.deepEqual(await statusOf(advising), notStarted, 'Advising students are not automatically assigned');
  await unassignCohort(f.cohort, f.users[0]._id);
  assert.deepEqual(await statusOf(f.users[0]), unassigned);
  assert.deepEqual(await statusOf(f.users[1]), assigned);
  await unassignCohort(f.cohort);
  for (const user of f.users) assert.deepEqual(await statusOf(user), user === advising ? notStarted : unassigned);
  assert.ok([...f.lectures.values(), ...f.tutorials.values()].every((entry) => entry.publicationStatus === 'published'));
});

test('cohort assignment selects only active matching normal students, balances deterministically and is repeatable', async (t) => {
  const f = fixture(t, 36);
  const eligibleIds = new Set(f.users.map(idOf));
  f.users.push(...Array.from({ length: 4 }, () => ({ ...f.users[0], _id: id(), role: 'advising_student' })));
  f.users.push(...[
    { ...f.users[0], _id: id(), isActive: false },
    { ...f.users[0], _id: id(), major: id() },
    { ...f.users[0], _id: id(), currentSemester: 3 },
    ...ROLES.filter((role) => !['normal_student', 'advising_student'].includes(role)).map((role) => ({ ...f.users[0], _id: id(), role })),
  ]);
  const withoutLockVersion = (key, value) => key === '__v' ? undefined : value;
  const userSnapshot = JSON.stringify(f.users, withoutLockVersion);
  const lectures = await generateTemplates('LECTURE', f.cohort);
  const tutorials = await generateTemplates('TUTORIAL', f.cohort);
  assert.equal(lectures.studentCount, 40);
  assert.equal(lectures.groupCount, 3);
  assert.equal(tutorials.subgroupCount, 6);
  assert.ok([...lectures.templates, ...tutorials.templates].every((entry) => entry.publicationStatus === 'draft'));
  f.users.reverse();
  const result = await assignCohort(f.cohort);
  assert.equal(result.studentCount, 36);
  assert.equal(result.assignedCount, 36);
  assert.equal(result.totalAssignedCount, 36);
  assert.equal(result.unchangedCount, 0);
  assert.equal(result.publicationStatus, 'published');
  assert.deepEqual(new Set(result.assignments.map((entry) => idOf(entry.student))), eligibleIds);
  for (const groupNumber of [1, 2, 3]) {
    const group = result.assignments.filter((entry) => entry.groupNumber === groupNumber);
    assert.equal(group.length, 12);
    for (const tutorialNumber of [1, 2]) assert.equal(group.filter((entry) => entry.tutorialNumber === tutorialNumber).length, 6);
  }
  assert.ok([...f.lectures.values(), ...f.tutorials.values()].every((entry) => entry.publicationStatus === 'published'));
  const before = JSON.stringify(f.state.assignments);
  const writes = f.state.writes; const publicationWrites = f.state.publicationWrites;
  const repeated = await assignCohort(f.cohort);
  assert.equal(repeated.assignedCount, 0);
  assert.equal(repeated.unchangedCount, 36);
  assert.equal(JSON.stringify(f.state.assignments), before);
  assert.equal(f.state.writes, writes);
  assert.equal(f.state.publicationWrites, publicationWrites);
  const mapping = (items) => items.map((entry) => [idOf(entry.student), entry.groupNumber, entry.tutorialNumber]);
  await unassignCohort(f.cohort);
  f.users.reverse();
  assert.equal(JSON.stringify(f.users, withoutLockVersion), userSnapshot);
  assert.deepEqual(mapping((await assignCohort(f.cohort)).assignments), mapping(result.assignments));
});

test('assignment permanently publishes the whole cohort until all students are unassigned and templates deleted', async (t) => {
  const f = fixture(t, 3);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  await assignCohort(f.cohort);
  const lecture = [...f.lectures.values()][0]; const tutorial = [...f.tutorials.values()][0];
  for (const [kind, template] of [['LECTURE', lecture], ['TUTORIAL', tutorial]]) {
    await assert.rejects(editTemplate(kind, template._id, {}), (error) => error.code === 'SCHEDULE_PUBLISHED');
    assert.equal((await getTemplate(kind, template._id)).template.publicationStatus, 'published');
  }
  await assert.rejects(deleteCohortTemplates(f.cohort), (error) => error.code === 'STUDENT_SCHEDULE_REFERENCED');
  assert.deepEqual(await unassignCohort(f.cohort, f.users[0]._id), { deletedCount: 1 });
  assert.deepEqual(await unassignCohort(f.cohort), { deletedCount: 2 });
  assert.equal((await listCohortAssignments(f.cohort)).publicationStatus, 'published');
  assert.ok([...f.lectures.values(), ...f.tutorials.values()].every((entry) => entry.publicationStatus === 'published'));
  for (const [kind, template] of [['LECTURE', lecture], ['TUTORIAL', tutorial]]) {
    await assert.rejects(editTemplate(kind, template._id, {}), (error) => error.code === 'SCHEDULE_PUBLISHED');
  }
  assert.deepEqual(await deleteCohortTemplates(f.cohort), { deletedLectureTemplates: 1, deletedTutorialTemplates: 1, deletedElectiveSchedules: 0 });
  assert.equal((await generateTemplates('LECTURE', f.cohort)).templates[0].publicationStatus, 'draft');
});

test('missing stages, incomplete subdivisions and same-term assignments elsewhere reject atomically', async (t) => {
  const f = fixture(t, 2);
  await assert.rejects(assignCohort(f.cohort), (error) => error.code === 'LECTURES_REQUIRED');
  await generateTemplates('LECTURE', f.cohort);
  await assert.rejects(assignCohort(f.cohort), (error) => error.code === 'TUTORIALS_REQUIRED');
  await generateTemplates('TUTORIAL', f.cohort);
  const template = [...f.tutorials.values()][0];
  f.tutorials.set(idOf(template), { ...template, plannedStudentCount: 1 });
  await assert.rejects(assignCohort(f.cohort), (error) => error.code === 'TUTORIALS_REQUIRED');
  f.tutorials.set(idOf(template), template);
  const foreign = { _id: id(), ...f.cohort, major: id(), student: f.users[0]._id, groupNumber: 1, tutorialNumber: 1 };
  f.state.assignments.push(foreign);
  const writes = f.state.writes;
  await assert.rejects(assignCohort(f.cohort), (error) => error.code === 'STUDENT_ALREADY_ASSIGNED');
  assert.deepEqual(f.state.assignments, [foreign]);
  assert.equal(f.state.writes, writes);
  assert.equal(f.state.publicationWrites, 0);
});

test('assignment enforces both lecture and subgroup reserve limits without partial writes', async (t) => {
  for (const initialCount of [8, 16]) await t.test(`${initialCount} planned students`, async (t) => {
    const f = fixture(t, initialCount);
    await generateTemplates('LECTURE', f.cohort);
    await generateTemplates('TUTORIAL', f.cohort);
    f.users.push({ ...f.users[0], _id: id(), studentId: '73-9999' });
    const writes = f.state.writes;
    await assert.rejects(assignCohort(f.cohort), (error) => error.code === 'NORMAL_CAPACITY_EXCEEDED');
    assert.equal(f.state.assignments.length, 0);
    assert.equal(f.state.writes, writes);
    assert.ok([...f.lectures.values(), ...f.tutorials.values()].every((entry) => entry.publicationStatus === 'draft'));
  });
});

test('assignment retains seats of inactive assigned users until explicitly unassigned', async (t) => {
  const f = fixture(t, 16);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  await assignCohort(f.cohort);
  const before = JSON.stringify(f.state.assignments);
  f.users[0].isActive = false;
  f.users.push({ ...f.users[1], _id: id(), studentId: '73-9999' });
  await assert.rejects(assignCohort(f.cohort), (error) => error.code === 'NORMAL_CAPACITY_EXCEEDED');
  assert.equal(JSON.stringify(f.state.assignments), before);
  await unassignCohort(f.cohort, f.users[0]._id);
  const result = await assignCohort(f.cohort);
  assert.equal(result.assignedCount, 1);
  assert.equal(result.unchangedCount, 15);
  assert.equal(result.totalAssignedCount, 16);
});

test('assignment write and publication failures roll back assignments and both template statuses', async (t) => {
  const f = fixture(t, 3);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  const before = JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]);
  f.state.failOnWrite = f.state.writes + 2;
  await assert.rejects(assignCohort(f.cohort), /Simulated write failure/);
  assert.equal(f.state.assignments.length, 0);
  assert.equal(JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]), before);
  f.state.failOnWrite = 0;
  f.state.failOnPublish = Tutorial.modelName;
  await assert.rejects(assignCohort(f.cohort), /Simulated publication failure/);
  assert.equal(f.state.assignments.length, 0);
  assert.equal(JSON.stringify([...f.lectures.values(), ...f.tutorials.values()]), before);
});

test('assignment and unassignment allow inactive non-archived terms while archived terms are read-only', async (t) => {
  const f = fixture(t, 2);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  f.term.isActive = false;
  assert.equal((await assignCohort(f.cohort)).assignedCount, 2);
  assert.equal((await unassignCohort(f.cohort, f.users[0]._id)).deletedCount, 1);
  f.term.isArchived = true;
  await assert.rejects(assignCohort(f.cohort), (error) => error.code === 'ARCHIVED_TERM');
  await assert.rejects(unassignCohort(f.cohort), (error) => error.code === 'ARCHIVED_TERM');
  const history = await listCohortAssignments(f.cohort);
  assert.equal(history.assignedCount, 1);
  assert.equal(history.assignments[0].student.fullName, f.users[1].fullName);
});

test('single and cohort unassignment are idempotent and preserve other students, cohorts and terms', async (t) => {
  const f = fixture(t, 3);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  await assignCohort(f.cohort);
  const foreign = [
    { _id: id(), ...f.cohort, major: id(), student: id() },
    { _id: id(), ...f.cohort, semesterNumber: 3, student: id() },
    { _id: id(), ...f.cohort, academicTerm: id(), student: id() },
  ];
  f.state.assignments.push(...foreign);
  assert.deepEqual(await unassignCohort(f.cohort, foreign[0].student), { deletedCount: 0 });
  assert.deepEqual(await unassignCohort(f.cohort, f.users[0]._id), { deletedCount: 1 });
  assert.deepEqual(await unassignCohort(f.cohort, f.users[0]._id), { deletedCount: 0 });
  const before = JSON.stringify(f.state.assignments);
  f.state.failOnDelete = StudentSchedule.modelName;
  await assert.rejects(unassignCohort(f.cohort), /Simulated assignment deletion failure/);
  assert.equal(JSON.stringify(f.state.assignments), before);
  f.state.failOnDelete = null;
  assert.deepEqual(await unassignCohort(f.cohort), { deletedCount: 2 });
  assert.deepEqual(await unassignCohort(f.cohort), { deletedCount: 0 });
  assert.deepEqual(f.state.assignments, foreign);
});

test('legacy assignment references freeze templates and remain published after the last unassignment', async (t) => {
  const f = fixture(t, 1);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  const lecture = [...f.lectures.values()][0];
  f.state.assignments.push({ _id: id(), ...f.cohort, student: f.users[0]._id, groupNumber: 1, tutorialNumber: 1 });
  await assert.rejects(editTemplate('LECTURE', lecture._id, {}), (error) => error.code === 'SCHEDULE_PUBLISHED');
  await unassignCohort(f.cohort);
  await assert.rejects(editTemplate('LECTURE', lecture._id, {}), (error) => error.code === 'SCHEDULE_PUBLISHED');
});

test('an advising-only cohort is not assigned or published', async (t) => {
  const f = fixture(t, 4);
  for (const user of f.users) user.role = 'advising_student';
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  const result = await assignCohort(f.cohort);
  assert.equal(result.assignedCount, 0);
  assert.equal(result.studentCount, 0);
  assert.equal(result.publicationStatus, 'draft');
  assert.equal(f.state.assignments.length, 0);
  assert.equal(f.state.publicationWrites, 0);
});

test('assignment APIs enforce coordinator authorization, cohort validation and populated read responses', async (t) => {
  const f = fixture(t, 1);
  await generateTemplates('LECTURE', f.cohort);
  await generateTemplates('TUTORIAL', f.cohort);
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'unit-test-assignment-secret';
  t.after(() => { if (previous === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previous; });
  let user;
  t.mock.method(User, 'findById', () => query(user));
  const userId = id(); const token = jwt.sign({ sub: userId, ver: 0 }, process.env.JWT_SECRET);
  const cohort = { academicTermId: f.cohort.academicTerm, majorId: f.cohort.major, semesterNumber: 1 };
  function request(method, url, { role = 'coordinator', body = {}, query = {}, authenticated = true } = {}) {
    user = { _id: userId, role, isActive: true, tokenVersion: 0 };
    return new Promise((resolve, reject) => {
      const res = response();
      res.json = function (value) { this.body = value; resolve(this); return this; };
      assignmentRoutes.handle({ method, url, body, query, get: () => authenticated ? `Bearer ${token}` : '' }, res,
        (error) => error ? reject(error) : resolve({ statusCode: 404 }));
    });
  }
  for (const [method, url] of [['POST', '/'], ['GET', '/'], ['DELETE', '/cohort'], ['DELETE', `/${f.users[0]._id}`]]) {
    assert.equal((await request(method, url, { authenticated: false })).statusCode, 401);
    for (const role of ROLES.filter((role) => role !== 'coordinator')) assert.equal((await request(method, url, { role })).statusCode, 403);
    assert.equal((await request(method, url)).statusCode, 400);
    assert.equal((await request(method, url, { body: { ...cohort, semesterNumber: 0 }, query: { ...cohort, extra: 'bad' } })).statusCode, 400);
  }
  assert.equal((await request('POST', '/', { body: { studentId: f.users[0]._id, templateId: id() } })).statusCode, 400);
  assert.equal((await request('DELETE', '/61-0001', { query: cohort })).statusCode, 400);
  const assigned = await request('POST', '/', { body: cohort });
  assert.equal(assigned.statusCode, 201);
  assert.equal(assigned.body.assignedCount, 1);
  assert.equal((await request('POST', '/', { body: cohort })).statusCode, 200);
  const listed = await request('GET', '/', { query: cohort });
  assert.equal(listed.statusCode, 200);
  assert.equal(listed.body.assignments[0].student.email, f.users[0].email);
  assert.deepEqual((await request('DELETE', `/${f.users[0]._id}`, { query: cohort })).body, { deletedCount: 1 });
  assert.deepEqual((await request('DELETE', '/cohort', { query: cohort })).body, { deletedCount: 0 });
});

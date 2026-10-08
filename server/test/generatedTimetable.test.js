import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import {
  DAY_FIELDS, INSTRUCTOR_CATEGORY, HOUR_FIELDS, balancedSizes, emptyDays, eligibleOffering,
  flattenTemplate, placeMeetings, validateTimetables, combineDays,
} from '../config/generatedTimetable.js';

const id = () => String(new mongoose.Types.ObjectId());
function fixture() {
  const cohort = { academicTerm: id(), major: id(), semesterNumber: 1 };
  const offering = { _id: id(), term: cohort.academicTerm, publicationStatus: 'published',
    course: { _id: id(), code: 'CSEN101', majors: [cohort.major], recommendedSemesters: [{ major: cohort.major, semester: 1 }],
      lectureHours: 2, tutorialHours: 2, labHours: 2, isArchived: false },
    instructors: Object.values(INSTRUCTOR_CATEGORY).map((instructorType) => ({ name: instructorType, email: `${instructorType.replaceAll(' ', '')}@guc.edu.eg`, instructorType })) };
  const rooms = ['LECTURE', 'TUTORIAL', 'LAB'].map((roomType) => ({ _id: id(), roomType }));
  const template = (componentType = 'LECTURE', groupNumber = 1, tutorialNumber = 1) => ({ ...cohort, groupNumber, plannedStudentCount: 20, ...emptyDays(),
    ...(componentType !== 'LECTURE' ? { tutorialNumber, plannedStudentCount: 10 } : {}) });
  const meeting = (componentType = 'LECTURE') => ({ courseOffering: offering._id, componentType,
    room: rooms.find((room) => room.roomType === componentType)._id,
    instructor: offering.instructors.find((staff) => staff.instructorType === INSTRUCTOR_CATEGORY[componentType]) });
  return { cohort, offering, rooms, template, meeting };
}

test('models use exactly the requested collection names and cohort/student unique indexes', async () => {
  const { cohort, template, meeting } = fixture();
  assert.equal(Lecture.collection.name, 'LectureScheduleTemplates');
  assert.equal(Tutorial.collection.name, 'TutorialScheduleTemplates');
  assert.equal(StudentSchedule.collection.name, 'StudentSchedule');
  for (const [Model, value] of [[Lecture, template()], [Tutorial, template('LAB')]]) {
    const component = value.tutorialNumber ? 'LAB' : 'LECTURE';
    value.saturday[0].oddWeeks = meeting(component);
    const document = new Model(value);
    await document.validate();
    assert.equal(document.publicationStatus, 'draft');
    await assert.rejects(new Model({ ...value, publicationStatus: 'unknown' }).validate());
    await new Model({ ...value, publicationStatus: 'published' }).validate();
    assert.equal(document.offeringIds.length, 1);
    assert.equal(flattenTemplate(document)[0].courseOffering.toString(), value.saturday[0].oddWeeks.courseOffering);
    assert.ok(Model.schema.indexes().some(([fields, options]) => options.unique && fields.academicTerm && fields.major && fields.groupNumber));
    for (const day of DAY_FIELDS) {
      const invalid = new Model({ ...value, [day]: [] });
      await assert.rejects(invalid.validate(), /exactly five/);
    }
    await assert.rejects(new Model({ ...value, sunday: [null, {}, {}, {}, {}] }).validate(), /non-null/);
    assert.throws(() => new Model({ ...value, friday: [] }), /not in schema/);
  }
  const weeklyConflict = template();
  weeklyConflict.saturday[0] = { everyWeek: meeting(), oddWeeks: meeting(), evenWeeks: null };
  await assert.rejects(new Lecture(weeklyConflict).validate(), /cannot share/);
  assert.throws(() => new Tutorial({ ...template('LAB'), componentType: 'LAB' }), /not in schema/);
  const invalidComponent = template('TUTORIAL');
  invalidComponent.saturday[0].everyWeek = meeting('LECTURE');
  await assert.rejects(new Tutorial(invalidComponent).validate(), /Meeting component/);
  await assert.rejects(new Lecture({ ...template(), plannedStudentCount: 21 }).validate());
  await assert.rejects(new Tutorial({ ...template('TUTORIAL'), plannedStudentCount: 11 }).validate());
  const mixed = template('TUTORIAL');
  mixed.saturday[0].everyWeek = meeting('TUTORIAL');
  mixed.sunday[0].everyWeek = meeting('LAB');
  await new Tutorial(mixed).validate();
  const [tutorialIndex] = Tutorial.schema.indexes().find(([, options]) => options.unique);
  assert.deepEqual(tutorialIndex, { academicTerm: 1, major: 1, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 });
  const assignment = new StudentSchedule({ ...cohort, student: id(), groupNumber: 1, tutorialNumber: 1 });
  await assignment.validate();
  assert.ok(StudentSchedule.schema.indexes().some(([fields, options]) => fields.student === 1 && fields.academicTerm === 1 && options.unique));
  assignment.tutorialNumber = 0;
  await assert.rejects(assignment.validate());
});

test('balanced cohort sizes respect capacity and handle partial and empty cohorts', () => {
  assert.deepEqual(balancedSizes(80, 20), [20, 20, 20, 20]);
  assert.deepEqual(balancedSizes(25, 20), [13, 12]);
  assert.deepEqual(balancedSizes(13, 10), [7, 6]);
  assert.deepEqual(balancedSizes(5, 10), [5]);
  assert.deepEqual(balancedSizes(0, 20), []);
  assert.throws(() => balancedSizes(-1, 20));
});

test('course selection requires published, non-archived term/major/semester eligibility', () => {
  const { cohort, offering } = fixture();
  assert.equal(eligibleOffering(offering, cohort), true);
  for (const change of [{ publicationStatus: 'draft' }, { term: id() }, { course: { ...offering.course, isArchived: true } },
    { course: { ...offering.course, majors: [] } }, { course: { ...offering.course, recommendedSemesters: [] } }]) {
    assert.equal(Boolean(eligibleOffering({ ...offering, ...change }, cohort)), false);
  }
  assert.equal(eligibleOffering(offering, { ...cohort, semesterNumber: 2 }), false);
});

test('all components follow the 0–5 hour weekly/alternating rule with correct staff and rooms', () => {
  for (const component of ['LECTURE', 'TUTORIAL', 'LAB']) for (let hours = 0; hours <= 5; hours += 1) {
    const { offering, rooms, template } = fixture();
    offering.course.lectureHours = 0;
    offering.course.tutorialHours = 0;
    offering.course.labHours = 0;
    offering.course[HOUR_FIELDS[component]] = hours;
    const docs = [template(component)];
    placeMeetings(docs, [offering], rooms, []);
    validateTimetables(docs, [offering], rooms);
    const meetings = flattenTemplate(docs[0]);
    assert.equal(meetings.filter((entry) => entry.weekPattern === 'EVERY_WEEK').length, Math.floor(hours / 2));
    assert.equal(meetings.filter((entry) => entry.weekPattern !== 'EVERY_WEEK').length, hours % 2);
    assert.ok(meetings.every((entry) => entry.instructor.instructorType === INSTRUCTOR_CATEGORY[component]));
  }
});

test('opposite alternating weeks share a slot, while weekly or same-week collisions fail', () => {
  const { offering, rooms, template, meeting } = fixture();
  offering.course.lectureHours = 1;
  const first = template('LECTURE', 1); const second = template('LECTURE', 2);
  first.saturday[0].oddWeeks = meeting(); second.saturday[0].evenWeeks = meeting();
  validateTimetables([first, second], [offering], rooms);
  second.saturday[0] = { everyWeek: null, oddWeeks: meeting(), evenWeeks: null };
  assert.throws(() => validateTimetables([first, second], [offering], rooms), /Conflicting/);
  offering.course.lectureHours = 2;
  first.saturday[0] = { everyWeek: meeting(), oddWeeks: null, evenWeeks: null };
  second.saturday[0] = { everyWeek: meeting(), oddWeeks: null, evenWeeks: null };
  assert.throws(() => validateTimetables([first, second], [offering], rooms), /Conflicting/);
});

test('student collisions span lectures, tutorials and labs, while separate subgroups can overlap', () => {
  const { offering, rooms, template, meeting } = fixture();
  const lecture = template(); const tutorial = template('TUTORIAL');
  lecture.saturday[0].everyWeek = meeting(); tutorial.saturday[0].everyWeek = meeting('TUTORIAL');
  assert.throws(() => validateTimetables([lecture, tutorial], [offering], rooms), /student group/);
  lecture.saturday[0].everyWeek = null; lecture.sunday[0].everyWeek = meeting();
  tutorial.saturday[0].oddWeeks = meeting('LAB');
  assert.throws(() => validateTimetables([lecture, tutorial], [offering], rooms), /cannot share/);
  tutorial.saturday[0].oddWeeks = null;
  tutorial.monday[0].everyWeek = meeting('LAB');
  const second = template('TUTORIAL', 1, 2);
  second.saturday[0].everyWeek = meeting('LAB');
  second.monday[0].everyWeek = meeting('TUTORIAL');
  validateTimetables([lecture, tutorial, second], [offering], rooms);
  const combined = combineDays([lecture, tutorial]);
  assert.equal(combined.saturday[0].everyWeek.componentType, 'TUTORIAL');
  assert.equal(combined.sunday[0].everyWeek.componentType, 'LECTURE');
  assert.equal(combined.monday[0].everyWeek.componentType, 'LAB');
});

test('instructor conflicts work across majors/courses and normalize staff identity', () => {
  const { offering, rooms, template, meeting } = fixture();
  const secondOffering = structuredClone(offering);
  secondOffering._id = id(); secondOffering.course.code = 'CSEN102';
  const secondRoom = { _id: id(), roomType: 'LECTURE' }; rooms.push(secondRoom);
  const first = template(); const second = template('LECTURE', 2);
  first.saturday[0].everyWeek = meeting();
  second.saturday[0].everyWeek = { ...meeting(), courseOffering: secondOffering._id, room: secondRoom._id,
    instructor: { ...meeting().instructor, email: meeting().instructor.email.toUpperCase() } };
  // Add the other required offering meetings at different times.
  first.sunday[0].everyWeek = { ...meeting(), courseOffering: secondOffering._id };
  second.monday[0].everyWeek = meeting();
  assert.throws(() => validateTimetables([first, second], [offering, secondOffering], rooms), /instructor/);
});

test('validation rejects removed meetings, wrong room types and wrong instructor categories', () => {
  const { offering, rooms, template, meeting } = fixture();
  assert.throws(() => validateTimetables([template()], [offering], rooms), /requires 1 weekly/);
  const doc = template(); doc.saturday[0].everyWeek = meeting();
  doc.saturday[0].everyWeek.room = rooms[1]._id;
  assert.throws(() => validateTimetables([doc], [offering], rooms), /LECTURE room/);
  doc.saturday[0].everyWeek = meeting();
  doc.saturday[0].everyWeek.instructor = offering.instructors[1];
  assert.throws(() => validateTimetables([doc], [offering], rooms), /categorized as Lecturer/);
});

test('generated meetings preserve user IDs and conflicts use the account despite renamed snapshots', async () => {
  const { offering, rooms, template, meeting } = fixture();
  const userId = id();
  offering.instructors[0].userId = userId;
  const generated = placeMeetings([template()], [offering], rooms, []);
  assert.equal(flattenTemplate(generated[0])[0].instructor.userId, userId);
  const stored = new Lecture(generated[0]);
  await stored.validate();
  assert.equal(String(flattenTemplate(stored)[0].instructor.userId), userId);

  const otherOffering = structuredClone(offering);
  otherOffering._id = id();
  otherOffering.instructors[0].name = 'Renamed teacher';
  otherOffering.instructors[0].email = 'renamed@guc.edu.eg';
  const otherRoom = { _id: id(), roomType: 'LECTURE' }; rooms.push(otherRoom);
  const first = template(); const second = template('LECTURE', 2);
  first.saturday[0].everyWeek = meeting();
  first.sunday[0].everyWeek = { ...meeting(), courseOffering: otherOffering._id, instructor: otherOffering.instructors[0] };
  second.saturday[0].everyWeek = { ...meeting(), courseOffering: otherOffering._id, instructor: otherOffering.instructors[0], room: otherRoom._id };
  second.monday[0].everyWeek = meeting();
  assert.throws(() => validateTimetables([first, second], [offering, otherOffering], rooms), /instructor/);

  // Distinct accounts with identical display names are distinct resources.
  otherOffering.instructors[0].userId = id();
  otherOffering.instructors[0].name = offering.instructors[0].name;
  otherOffering.instructors[0].email = offering.instructors[0].email;
  validateTimetables([first, second], [offering, otherOffering], rooms);
});

test('generator backtracks when the first random choice blocks a constrained later group', () => {
  const { offering, rooms, template, meeting } = fixture();
  const existing = [];
  for (const group of [1, 2]) {
    const occupied = template('LECTURE', group);
    for (const day of DAY_FIELDS) for (let slot = 0; slot < 5; slot += 1) {
      if (day === 'saturday' && (slot === 0 || (group === 1 && slot === 1))) continue;
      occupied[day][slot].everyWeek = { ...meeting(), room: id(), instructor: { name: `Other ${group}`, instructorType: 'Lecturer' } };
    }
    existing.push(occupied);
  }
  const result = placeMeetings([template('LECTURE', 1), template('LECTURE', 2)], [offering], rooms, existing, { random: () => 0.999 });
  assert.ok(result[0].saturday[1].everyWeek);
  assert.ok(result[1].saturday[0].everyWeek);
});

test('missing resources, impossible occupancy and bounded searches fail without a result', () => {
  const { offering, rooms, template, meeting } = fixture();
  assert.throws(() => placeMeetings([template()], [{ ...offering, instructors: [] }], rooms, []), /no Lecturer/);
  assert.throws(() => placeMeetings([template()], [offering], [], []), /No LECTURE rooms/);
  const occupied = template('LECTURE', 2);
  for (const day of DAY_FIELDS) for (let slot = 0; slot < 5; slot += 1) occupied[day][slot].everyWeek = meeting();
  assert.throws(() => placeMeetings([template()], [offering], rooms, [occupied]), /No collision-free/);
  assert.throws(() => placeMeetings([template()], [offering], rooms, [], { maxNodes: 0 }), (error) => error.code === 'SCHEDULING_SEARCH_LIMIT');
});

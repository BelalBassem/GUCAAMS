import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { electiveFixture, id } from './electiveFixture.js';
import { calculateElectiveProgress } from '../config/electiveProgress.js';
import { calculateStudentStanding } from '../config/studentStanding.js';
import { electiveMeetingConflict, flattenElectiveSchedule, validateElectiveSchedules } from '../config/electiveTimetable.js';
import { declarationAllowance } from '../config/electiveDeclaration.js';
import { seedElectives, planElectiveSeed, electiveSeedCourses } from '../seeds/seedElectives.js';
import { generateElectives, publishElectives, getElectiveSchedule, editElectives, deleteElectives } from '../controllers/electiveScheduleService.js';
import { getElectiveDeclaration, saveElectiveDeclaration, dropDeclaredElective } from '../controllers/electiveDeclarationService.js';
import { setAcademicRecordGrade, createEnrollments } from '../controllers/academicRecordWriteService.js';
import { readAssignedSchedule, eligibleSchedulePairs } from '../controllers/generatedScheduleReadService.js';
import { generateTemplates, editTemplate } from '../controllers/generatedScheduleTemplateService.js';
import { assignCohort, unassignCohort } from '../controllers/generatedScheduleAssignmentService.js';
import { generatedOfferingReferenceBlocker, generatedCohortBlocker, assertScheduledCourseChangeAllowed } from '../config/generatedScheduleReferences.js';
import { createSchedulePdf } from '../config/schedulePdf.js';
import scheduleRoutes from '../routes/electiveScheduleRoutes.js';
import declarationRoutes from '../routes/electiveDeclarationRoutes.js';
import majorRoutes from '../routes/majorRoutes.js';
import Major from '../models/majorModel.js';
import Course from '../models/courseModel.js';
import Record from '../models/academicRecordModel.js';
import User from '../models/userModel.js';
import Term from '../models/termModel.js';
import Offering from '../models/courseOfferingModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import Assignment from '../models/studentScheduleModel.js';
import Declaration from '../models/electiveDeclarationModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import { templateMeetings } from '../config/advisingSeats.js';

const asOf = new Date('2026-10-10T00:00:00Z');
const choices = [{ blockNumber: 1, offeringId: id(21) }, { blockNumber: 2, offeringId: id(22) }];
const save = (revision = 0, selections = choices, date = asOf) => saveElectiveDeclaration(id(3), { revision, selections }, { asOf: date });

test('normal elective registration rolls back when advising drafts hold the last alternative seats', async (t) => {
  const f = await prepared(t);
  const meetings = templateMeetings({ electives: rows(f, ElectiveSchedule), offerings: f.offerings });
  const meeting = meetings.find((row) => row.componentType === 'TUTORIAL' && row.courseOffering === id(21));
  for (let n = 0; n < 10; n++) rows(f, DraftSchedule).push({ _id: id(20000 + n), academicTerm: id(1), student: id(21000 + n),
    selectedMeetings: [{ slotId: meeting.slotId, offeringId: id(21) }] });
  await assert.rejects(save(), (error) => error.status === 409 && error.code === 'CAPACITY_EXCEEDED');
  assert.equal(rows(f, Declaration).length, 0); assert.equal(rows(f, Record).length, 0);
});
const rows = (f, Model) => f.store.get(Model);
const progress = (f, extra = {}) => calculateElectiveProgress({ student: f.student, major: f.major, courses: f.courses,
  records: rows(f, Record), terms: rows(f, Term), asOf, ...extra });
async function prepared(t) { const f = electiveFixture(t); await generateElectives(f.cohort); await publishElectives(f.cohort); return f; }

test('elective progress pools distinct passes across both semesters and preserves failed grades', (t) => {
  const f = electiveFixture(t);
  const records = [{ course: id(11), status: 'completed', grade: ' A ' }, { course: id(11), status: 'completed', grade: 'F' },
    { course: id(12), status: 'completed', grade: 'D' }, { course: id(13), status: 'in-progress' }];
  const result = progress(f, { records });
  assert.equal(result.requiredTotal, 4); assert.equal(result.requiredByCurrentSemester, 2);
  assert.equal(result.passedCount, 2); assert.equal(result.remainingCount, 2); assert.equal(result.activeRegistrationCount, 1);
  assert.equal(result.remainingToRegister, 1); assert.equal(result.overdueCount, 0);
  assert.equal(progress(f, { student: { ...f.student, currentSemester: 10 }, records }).requiredByCurrentSemester, 4);
});
test('archived passes count; other-major courses, D-minus, failures and unattended records do not', (t) => {
  const f = electiveFixture(t); f.courses[1].isArchived = true;
  f.courses[2].majors = [id(500)];
  const result = progress(f, { records: [{ course: id(11), status: 'completed', grade: 'D' }, { course: id(12), status: 'completed', grade: 'A' },
    { course: id(13), status: 'completed', grade: 'D-' }, { course: id(13), status: 'unattended', grade: 'A' }] });
  assert.equal(result.passedCount, 1); assert.equal(result.remainingCount, 3);
});
test('overdue elective slots use the original makeup deadlines and consume oldest credit first', (t) => {
  const f = electiveFixture(t); const student = { ...f.student, currentSemester: 11 };
  const terms = [...rows(f, Term), { _id: id(101), name: 'Spring 2027', termStart: '2027-02-01Z', termEnd: '2027-06-30Z' },
    { _id: id(102), name: 'Summer Makeup 2028', termStart: '2028-08-01Z', termEnd: '2028-08-31Z', makeupAttemptNumber: 2, makeupForTerms: [id(101)] }];
  const records = [{ course: id(11), status: 'completed', grade: 'A' }];
  const before = progress(f, { student, terms, records, asOf: new Date('2027-08-31Z') });
  assert.equal(before.overdueCount, 0);
  const after = progress(f, { student, terms, records, asOf: new Date('2028-09-01Z') });
  assert.equal(after.overdueCount, 3); assert.equal(after.unfilledSlots[0].requirementSemester, 9);
  const result = calculateStudentStanding({ student, courses: f.courses.filter((row) => row.courseType === 'ELECTIVE'), terms, records,
    majors: [f.major], asOf: new Date('2028-09-01Z') });
  assert.ok(result.advisingReasons.includes('FAILED_COURSES')); assert.equal(result.gpa, 1);
  assert.equal(result.advisingEvidence.filter((row) => row.source === 'ELECTIVE_REQUIREMENT').length, 3);
});
test('three optional elective failures do not create three mandatory course identities when quota is met', (t) => {
  const f = electiveFixture(t); const courses = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ ...f.courses[1], _id: id(100 + n), code: `E${n}` }));
  const records = courses.map((course, index) => ({ course: course._id, term: id(1), status: 'completed', grade: index < 4 ? 'A' : 'F' }));
  const result = calculateStudentStanding({ student: f.student, majors: [f.major], courses, records, terms: rows(f, Term), asOf: new Date('2030-01-01Z') });
  assert.equal(result.electiveProgress.remainingCount, 0); assert.ok(!result.advisingReasons.includes('FAILED_COURSES'));
  assert.equal(result.gpa, 19 / 7);
});
test('seed provides exactly ten shared courses and previews/applies idempotently', async (t) => {
  const f = electiveFixture(t); delete f.major.requiredElectivesBySemester;
  f.courses.forEach((course) => { course.code = `TEST${course.code}`; });
  rows(f, Major).push({ _id: id(200), name: 'Digital Media Engineering and Technology', faculty: id(90) });
  const preview = await seedElectives(); assert.equal(preview.coursesToInsert, 10); assert.equal(preview.majorsToConfigure, 2);
  assert.equal(f.writes, 0);
  const applied = await seedElectives({ apply: true }); assert.equal(applied.insertedCourses, 10);
  const sample = rows(f, Course).filter((row) => /^ELCT90[1-9]$|^ELCT910$/.test(row.code));
  assert.equal(sample.length, 10); assert.ok(sample.every((row) => row.majors.length === 2 && row.lectureHours === 2 && row.tutorialHours === 2 && row.labHours === 0));
  assert.equal((await seedElectives()).coursesToInsert, 0); assert.equal((await seedElectives({ apply: true })).configuredMajors, 0);
});
test('seed rejects conflicting samples and rolls back all inserts on write failure', async (t) => {
  const f = electiveFixture(t); delete f.major.requiredElectivesBySemester;
  f.courses.forEach((course) => { course.code = `TEST${course.code}`; });
  rows(f, Major).push({ _id: id(200), name: 'Digital Media Engineering and Technology', faculty: id(90) });
  const wanted = electiveSeedCourses(rows(f, Major));
  assert.ok(planElectiveSeed(rows(f, Major), [{ ...wanted[0], name: 'Conflicting name' }]).conflicts.length);
  f.failModel = 'Major'; await assert.rejects(seedElectives({ apply: true }), /Simulated/);
  assert.equal(rows(f, Course).length, 4); assert.equal(rows(f, Major)[0].requiredElectivesBySemester, undefined);
});
test('elective generation reserves four shared positions, allows parallel alternatives, and leaves core intact', async (t) => {
  const f = electiveFixture(t); const before = JSON.stringify([rows(f, Lecture), rows(f, Tutorial)]);
  const result = await generateElectives(f.cohort); assert.equal(result.count, 1);
  const schedule = rows(f, ElectiveSchedule)[0]; assert.equal(schedule.blocks.length, 2);
  assert.equal(schedule.blocks[0].options.length, 2);
  assert.equal(new Set(schedule.blocks.flatMap((row) => [JSON.stringify(row.lecture), JSON.stringify(row.tutorial)])).size, 4);
  assert.equal(JSON.stringify([rows(f, Lecture), rows(f, Tutorial)]), before);
  const detail = await getElectiveSchedule(schedule._id); assert.equal(detail.sessions.length, 6); assert.equal(detail.coreSessions.length, 2);
  await assert.rejects(generateElectives(f.cohort), /already exist/);
});
test('room and instructor conflicts are rejected even between mutually exclusive alternatives', async (t) => {
  const f = electiveFixture(t); await generateElectives(f.cohort);
  const original = rows(f, ElectiveSchedule)[0]; const changed = structuredClone(original);
  changed.blocks[0].options[1].lecture.room = changed.blocks[0].options[0].lecture.room;
  const offerings = f.offerings.map((row) => ({ ...row, course: f.courses.find((course) => course._id === row.course) }));
  assert.throws(() => validateElectiveSchedules([changed], [...rows(f, Lecture), ...rows(f, Tutorial)], offerings, f.rooms, [f.major]), /room/);
  const meetings = flattenElectiveSchedule(original, offerings);
  const first = meetings.find((row) => row.componentType === 'LECTURE');
  const parallel = meetings.find((row) => row.choiceKey === first.choiceKey && row.courseOffering !== first.courseOffering);
  assert.equal(electiveMeetingConflict(first, parallel), null);
  assert.equal(electiveMeetingConflict(first, { ...parallel, instructor: first.instructor }), 'instructor');
});
test('unsatisfiable elective resources leave no partial schedules', async (t) => {
  const f = electiveFixture(t);
  f.offerings[3].instructors[0] = f.offerings[1].instructors[0];
  await assert.rejects(generateElectives(f.cohort), /distinct .* instructors|collision-free|search limit/);
  assert.equal(rows(f, ElectiveSchedule).length, 0);
});
test('publication freezes positions and protects offerings and scheduled curriculum', async (t) => {
  const f = await prepared(t); const schedule = rows(f, ElectiveSchedule)[0];
  await assert.rejects(editElectives(schedule._id, { blocks: schedule.blocks, revision: schedule.__v }), /Published/);
  assert.match(await generatedOfferingReferenceBlocker(f.offerings[1], null), /elective/);
  const elective = { ...f.offerings[1], course: f.courses[1] };
  assert.match(await generatedCohortBlocker(elective, f.courses[1], null), /Elective schedules/);
  await assert.rejects(assertScheduledCourseChangeAllowed(f.courses[1], { courseType: 'CORE' }, null), /cannot change/);
});
test('semester eight cannot generate, edit, or assign templates, but semester eleven can have empty cores', async (t) => {
  const f = electiveFixture(t);
  for (const kind of ['LECTURE', 'TUTORIAL']) await assert.rejects(generateTemplates(kind, { ...f.cohort, semesterNumber: 8 }), /bachelor/);
  await assert.rejects(assignCohort({ ...f.cohort, semesterNumber: 8 }), /bachelor/);
  rows(f, Lecture)[0].semesterNumber = 8;
  await assert.rejects(editTemplate('LECTURE', id(80), {}), /bachelor/);
  rows(f, Lecture)[0].semesterNumber = 9;
  rows(f, User)[0].currentSemester = 11; rows(f, Assignment).length = 0;
  const cohort = { ...f.cohort, semesterNumber: 11 };
  assert.equal((await generateTemplates('LECTURE', cohort)).templates.length, 1);
  assert.equal((await generateTemplates('TUTORIAL', cohort)).templates.length, 1);
  assert.equal((await generateElectives(cohort)).count, 1);
});
test('declaration atomically registers only chosen electives and merges them into schedule, courses and PDF', async (t) => {
  const f = await prepared(t); const before = await getElectiveDeclaration(id(3), { asOf });
  assert.equal(before.allowedSelectionCount, 2); assert.equal(before.editable, true);
  const result = await save(); assert.equal(result.revision, 1); assert.equal(rows(f, Record).length, 2);
  const assigned = await readAssignedSchedule(id(3)); assert.equal(assigned.sessions.length, 6);
  assert.deepEqual(assigned.courses.map((row) => row.code), ['CORE901', 'ELCT901', 'ELCT902']);
  assert.ok(!assigned.sessions.some((row) => row.courseCode === 'ELCT903'));
  const pdf = await createSchedulePdf(User.hydrate(f.student), assigned); assert.ok(pdf.subarray(0, 4).equals(Buffer.from('%PDF')));
  const repeated = await save(0); assert.equal(repeated.revision, 1); assert.equal(rows(f, Record).length, 2);
  assert.equal(result.progress.activeRegistrationCount, 2); assert.equal(result.progress.passedCount, 0);
});
test('only one elective is declared when three distinct electives have already been passed', async (t) => {
  const f = await prepared(t);
  const extra = { ...f.courses[1], _id: id(450), code: 'ELCT950' }; rows(f, Course).push(extra);
  for (const course of [id(11), id(13), id(450)]) rows(f, Record).push({ _id: id(500 + rows(f, Record).length), student: id(3), course, term: id(1), status: 'completed', grade: 'A' });
  const result = await save(0, [choices[1]]); assert.equal(result.allowedSelectionCount, 1); assert.equal(result.selections.length, 1);
  assert.equal(result.progress.remainingCount, 1);
});
test('already passed electives and duplicate blocks or offerings are rejected without registrations', async (t) => {
  const f = await prepared(t);
  await assert.rejects(save(0, [choices[0], choices[0]]), /distinct/);
  rows(f, Record).push({ _id: id(500), student: id(3), course: id(11), term: id(1), status: 'completed', grade: 'A' });
  await assert.rejects(save(), /passed/);
  await assert.rejects(createEnrollments({ studentId: id(3), termId: id(1), courseIds: [id(11)] }, { asOf }), /passed/);
  assert.equal(rows(f, Record).length, 1); assert.equal(rows(f, Declaration).length, 0);
});
test('prerequisite failures, stale revisions, and unavailable blocks are rejected atomically', async (t) => {
  const f = await prepared(t);
  rows(f, Course)[1].prerequisites = [id(10)]; await assert.rejects(save(), /Prerequisites/);
  assert.equal(rows(f, Record).length, 0); rows(f, Course)[1].prerequisites = [];
  await save(); await assert.rejects(save(0, [choices[1], { blockNumber: 1, offeringId: id(23) }]), /changed/);
  await assert.rejects(save(1, [choices[1], { blockNumber: 1, offeringId: id(22) }]), /distinct|available/);
  assert.equal(rows(f, Record).length, 2);
});
test('replacing a declaration rolls back dropped and added records if a later write fails', async (t) => {
  const f = await prepared(t); await save(); const before = JSON.stringify(rows(f, Record));
  f.failModel = 'ElectiveDeclaration';
  await assert.rejects(save(1, [{ blockNumber: 1, offeringId: id(23) }, choices[1]]), /Simulated/);
  assert.equal(JSON.stringify(rows(f, Record)), before); assert.equal(rows(f, Declaration)[0].revision, 1);
});
test('replacement succeeds before add deadline; ungraded drops remain available after add closes', async (t) => {
  const f = await prepared(t); await save();
  const replaced = await save(1, [{ blockNumber: 1, offeringId: id(23) }, choices[1]]);
  assert.equal(replaced.revision, 2); assert.equal(rows(f, Record).length, 2);
  await assert.rejects(save(2, choices, new Date('2026-10-16Z')), /add deadline/);
  const dropped = await dropDeclaredElective(id(3), 1, 2, { asOf: new Date('2026-10-16Z') });
  assert.equal(dropped.selections.length, 1); assert.equal(rows(f, Record).length, 1);
  await assert.rejects(dropDeclaredElective(id(3), 2, 3, { asOf: new Date('2026-10-19Z') }), /drop deadline/);
});
test('graded registrations cannot be dropped or replaced and their declaration survives role conversion', async (t) => {
  const f = await prepared(t); await save();
  await setAcademicRecordGrade(rows(f, Record)[0]._id, 'D+', { asOf });
  assert.equal(rows(f, User)[0].role, 'advising_student');
  const read = await getElectiveDeclaration(id(3), { asOf }); assert.equal(read.state, 'READ_ONLY'); assert.equal(read.selections.length, 2);
  await assert.rejects(dropDeclaredElective(id(3), 1, 1, { asOf }), /normal/);
  rows(f, User)[0].role = 'normal_student';
  await assert.rejects(dropDeclaredElective(id(3), 1, 1, { asOf }), /ungraded/);
});
test('concurrent submissions are idempotent or return a revision conflict, never duplicate enrollments', async (t) => {
  const f = await prepared(t);
  const results = await Promise.allSettled([save(), save()]); assert.ok(results.every((row) => row.status === 'fulfilled'));
  assert.equal(rows(f, Record).length, 2); assert.equal(rows(f, Declaration).length, 1);
  const different = await Promise.allSettled([save(1, [{ blockNumber: 1, offeringId: id(23) }, choices[1]]), save(1, choices)]);
  assert.ok(different.some((row) => row.status === 'rejected' && row.reason.code === 'DECLARATION_CHANGED'));
  assert.equal(rows(f, Record).length, 2);
});
test('a grade change before the shared student lock is reflected in pass eligibility', async (t) => {
  const f = await prepared(t);
  f.onLock = () => rows(f, Record).push({ _id: id(500), student: id(3), course: id(11), term: id(1), status: 'completed', grade: 'A' });
  await assert.rejects(save(), /passed/); assert.equal(rows(f, Declaration).length, 0);
});
test('unassignment preserves declarations and enrollment history; compatible reassignment merges choices again', async (t) => {
  const f = await prepared(t); await save();
  await unassignCohort(f.cohort, id(3)); assert.equal(rows(f, Declaration).length, 1); assert.equal(rows(f, Record).length, 2);
  assert.equal(await readAssignedSchedule(id(3), { allowUnassigned: true }), null);
  const result = await assignCohort(f.cohort); assert.equal(result.assignedCount, 1);
  assert.equal((await readAssignedSchedule(id(3))).sessions.length, 6);
  await assert.rejects(deleteElectives(f.cohort), /declared/);
  await unassignCohort(f.cohort, id(3)); await deleteElectives(f.cohort);
  await assert.rejects(assignCohort(f.cohort), /declared/);
});
test('active registrations in other terms reduce the allowed declaration count', (t) => {
  const f = electiveFixture(t);
  const records = [{ _id: id(500), student: id(3), course: id(11), term: id(999), status: 'in-progress' },
    { _id: id(501), student: id(3), course: id(12), term: id(999), status: 'completed', grade: 'A' },
    { _id: id(502), student: id(3), course: id(13), term: id(999), status: 'completed', grade: 'A' }];
  const p = progress(f, { records });
  assert.equal(declarationAllowance({ student: f.student, major: f.major, progress: p, records, courses: f.courses, termId: id(1) }), 1);
});
test('swap previews retain elective courses and omit groups lacking the selected options', async (t) => {
  const f = await prepared(t); await save(); const own = await readAssignedSchedule(id(3));
  const lecture = { ...rows(f, Lecture)[0], _id: id(700), publicationStatus: 'published', groupNumber: 2 };
  const tutorial = { ...rows(f, Tutorial)[0], _id: id(701), publicationStatus: 'published', groupNumber: 2 };
  const elective = { ...rows(f, ElectiveSchedule)[0], _id: id(702), groupNumber: 2 };
  const sessions = own.sessions.map((row) => ({ ...row, groupNumber: 2, sourceTemplateId: row.electiveBlock ? id(702) : row.type === 'LECTURE' ? id(700) : id(701) }));
  assert.equal(eligibleSchedulePairs(own.assignment, own.sessions, [lecture], [tutorial], sessions, [elective]).length, 1);
  assert.equal(eligibleSchedulePairs(own.assignment, own.sessions, [lecture], [tutorial], sessions.filter((row) => !row.electiveBlock), []).length, 0);
});

async function routeRequest(router, { role = 'normal_student', method = 'GET', url = '/me', body = {}, query = {}, token = true } = {}) {
  const secret = 'isolated-elective-test-secret'; process.env.JWT_SECRET = secret;
  const authorization = token ? `Bearer ${jwt.sign({ sub: id(3), ver: 0 }, secret)}` : '';
  return new Promise((resolve, reject) => {
    const req = { method, url, body, query, get: () => authorization };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { resolve({ status: this.statusCode, body }); return this; } };
    router.handle(req, res, (error) => reject(error ?? new Error(`Unhandled ${role} ${method} ${url}`)));
  });
}
test('HTTP routes enforce authentication, roles, semester guards, body validation and declaration revisions', async (t) => {
  const f = await prepared(t); const old = process.env.JWT_SECRET; t.after(() => { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; });
  t.mock.timers.enable({ apis: ['Date'], now: asOf.getTime() });
  assert.equal((await routeRequest(declarationRoutes, { token: false })).status, 401);
  assert.equal((await routeRequest(declarationRoutes, { method: 'PUT', body: { selections: choices } })).status, 400);
  assert.equal((await routeRequest(declarationRoutes, { method: 'PUT', body: { revision: 0, selections: choices } })).status, 200);
  rows(f, User)[0].role = 'advising_student';
  assert.equal((await routeRequest(declarationRoutes, { method: 'PUT', body: { revision: 1, selections: choices } })).status, 403);
  assert.equal((await routeRequest(declarationRoutes)).status, 200);
  rows(f, User)[0].role = 'normal_student'; rows(f, User)[0].currentSemester = 7; rows(f, Declaration).length = 0;
  assert.equal((await routeRequest(declarationRoutes)).status, 403);
  assert.equal((await routeRequest(scheduleRoutes, { url: '/', query: {} })).status, 403);
});
test('major quota endpoint rejects duplicate semesters, requires administrator and protects existing schedules', async (t) => {
  const f = await prepared(t);
  const body = { requiredElectivesBySemester: [{ semester: 9, count: 1 }, { semester: 10, count: 2 }] };
  const url = `/${id(2)}/elective-requirements`;
  assert.equal((await routeRequest(majorRoutes, { method: 'PATCH', url, body })).status, 403);
  rows(f, User)[0].role = 'administrator';
  assert.equal((await routeRequest(majorRoutes, { method: 'PATCH', url, body: { requiredElectivesBySemester: [{ semester: 9, count: 1 }, { semester: 9, count: 2 }] } })).status, 400);
  assert.equal((await routeRequest(majorRoutes, { method: 'PATCH', url, body })).status, 409);
});

test('offering block edits preserve rosters; publication requires a block and fixed component hours', async (t) => {
  const { updateCourseOffering, listCourseOfferings } = await import('../controllers/courseOfferingController.js');
  const { setOfferingPublication } = await import('../controllers/courseOfferingPublicationController.js');
  const f = electiveFixture(t);
  const invoke = async (handler, body, offeringId = id(21)) => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await handler({ params: { id: offeringId }, body, query: { termId: id(1) } }, res, (error) => { throw error; }); return res;
  };
  rows(f, Offering)[1].publicationStatus = 'draft'; delete rows(f, Offering)[1].electiveBlock;
  assert.equal((await invoke(setOfferingPublication, { status: 'PUBLISHED' })).statusCode, 409);
  const roster = JSON.stringify(rows(f, Offering)[1].instructors);
  assert.equal((await invoke(updateCourseOffering, { electiveBlock: 1 })).statusCode, 200);
  assert.equal(JSON.stringify(rows(f, Offering)[1].instructors), roster);
  rows(f, Course)[1].labHours = 1;
  assert.equal((await invoke(setOfferingPublication, { status: 'PUBLISHED' })).statusCode, 409);
  rows(f, Course)[1].labHours = 0;
  assert.equal((await invoke(setOfferingPublication, { status: 'PUBLISHED' })).statusCode, 200);
  rows(f, Offering)[0].publicationStatus = 'draft'; rows(f, Lecture).length = 0; rows(f, Tutorial).length = 0;
  assert.equal((await invoke(updateCourseOffering, { electiveBlock: 1 }, id(20))).statusCode, 400);
  const listed = await invoke(listCourseOfferings, {});
  assert.equal(listed.body.offerings.length, 4); assert.equal(listed.body.offerings.filter((row) => row.electiveBlock).length, 3);
});

test('quota edits recalculate students atomically and roll back quota changes on standing write failure', async (t) => {
  const { updateElectiveRequirements } = await import('../controllers/majorController.js');
  const f = electiveFixture(t);
  const body = { requiredElectivesBySemester: [{ semester: 9, count: 1 }, { semester: 10, count: 1 }] };
  const invoke = async () => {
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
    await updateElectiveRequirements({ params: { id: id(2) }, body }, res, (error) => { throw error; }); return res;
  };
  f.failModel = 'User'; await assert.rejects(invoke(), /Simulated/);
  assert.deepEqual(rows(f, Major)[0].requiredElectivesBySemester, [{ semester: 9, count: 2 }, { semester: 10, count: 2 }]);
  f.failModel = null; assert.equal((await invoke()).statusCode, 200);
  assert.equal(rows(f, User)[0].academicStanding, 'Good Standing');
  assert.equal(rows(f, Major)[0].requiredElectivesBySemester[0].count, 1);
});

test('later semesters remain capped at two even if the administrator increases the quota', (t) => {
  const f = electiveFixture(t); const major = { ...f.major, requiredElectivesBySemester: [{ semester: 9, count: 3 }, { semester: 10, count: 3 }] };
  const student = { ...f.student, currentSemester: 11 };
  const p = progress(f, { student, major });
  assert.equal(declarationAllowance({ student, major, progress: p, records: [], courses: f.courses, termId: id(1) }), 2);
});

test('staff offering view counts declared students rather than all members for an elective', async (t) => {
  const { getCourseOfferingSchedule } = await import('../controllers/courseOfferingScheduleController.js');
  const f = await prepared(t); await save();
  const res = { json(value) { this.body = value; } };
  await getCourseOfferingSchedule({ params: { id: id(21) } }, res, (error) => { throw error; });
  assert.equal(res.body.sessions.length, 2); assert.ok(res.body.sessions.every((row) => row.assignedStudentCount === 1));
  await getCourseOfferingSchedule({ params: { id: id(23) } }, res, (error) => { throw error; });
  assert.ok(res.body.sessions.every((row) => row.assignedStudentCount === 0));
});

test('concurrent elective corequisites can be selected together but unresolved prerequisites cannot', async (t) => {
  const f = await prepared(t); rows(f, Course)[1].corequisites = [id(12)]; rows(f, Course)[2].corequisites = [id(11)];
  const read = await getElectiveDeclaration(id(3), { asOf });
  assert.equal(read.blocks[0].options[0].eligible, true); assert.deepEqual(read.blocks[0].options[0].requiredConcurrentCourseIds, [id(12)]);
  await assert.rejects(save(0, [{ blockNumber: 1, offeringId: id(23) }, choices[1]]), /Prerequisites/);
  assert.equal(rows(f, Record).length, 0); await save(); assert.equal(rows(f, Record).length, 2);
});

test('only available blocks are required and semesters beyond ten allow a single outstanding choice', async (t) => {
  const f = await prepared(t); rows(f, Course)[2].prerequisites = [id(10)];
  assert.equal((await getElectiveDeclaration(id(3), { asOf })).allowedSelectionCount, 1);
  await save(0, [choices[0]]); assert.equal(rows(f, Record).length, 1);
  rows(f, User)[0].currentSemester = 11; rows(f, Assignment)[0].semesterNumber = 11;
  rows(f, ElectiveSchedule)[0].semesterNumber = 11;
  rows(f, Lecture)[0].semesterNumber = 11; rows(f, Tutorial)[0].semesterNumber = 11;
  rows(f, Course)[2].prerequisites = []; rows(f, Declaration).length = 0; rows(f, Record).length = 0;
  const read = await getElectiveDeclaration(id(3), { asOf }); assert.equal(read.minimumSelectionCount, 1); assert.equal(read.allowedSelectionCount, 2);
  await save(0, [choices[1]]); assert.equal(rows(f, Declaration)[0].selections.length, 1);
});

test('read-only verification confirms samples and detects broken references without writing', async (t) => {
  const { verifyElectives } = await import('../seeds/verifyElectives.js');
  const f = electiveFixture(t); f.courses.forEach((course) => { course.code = `TEST${course.code}`; });
  rows(f, Major).push({ _id: id(200), name: 'Digital Media Engineering and Technology', faculty: id(90) });
  for (const offering of f.offerings) for (const instructor of offering.instructors) rows(f, User).push({ _id: instructor.userId, role: 'staff' });
  await seedElectives({ apply: true }); const writes = f.writes;
  assert.equal((await verifyElectives()).ready, true); assert.equal(f.writes, writes);
  rows(f, Course).find((course) => course.code === 'ELCT901').prerequisites = [id(999)];
  assert.equal((await verifyElectives()).ready, false); assert.equal(f.writes, writes);
});

test('course catalogue response includes major quotas used by offering block selectors', async (t) => {
  const { listCourses } = await import('../controllers/courseController.js'); const f = electiveFixture(t);
  const original = Course.find.bind(Course); const projections = [];
  t.mock.method(Course, 'find', (...args) => { const query = original(...args); const populate = query.populate.bind(query);
    query.populate = (value) => { projections.push(value); return populate(value); }; return query; });
  const res = { json(value) { this.body = value; } }; await listCourses({ query: {} }, res, (error) => { throw error; });
  assert.ok(projections.find((entry) => entry.path === 'majors').select.includes('requiredElectivesBySemester'));
  assert.equal(res.body.courses.length, f.courses.length);
});

test('elective editing validates room types, roster membership, subgroup capacity and reserved off days', async (t) => {
  const f = electiveFixture(t); await generateElectives(f.cohort); const schedule = rows(f, ElectiveSchedule)[0];
  const check = (changed, core = [...rows(f, Lecture), ...rows(f, Tutorial)]) => validateElectiveSchedules([changed], core,
    f.offerings.map((row) => ({ ...row, course: f.courses.find((course) => course._id === row.course) })), f.rooms, [f.major]);
  let changed = structuredClone(schedule); changed.blocks[0].options[0].lecture.room = f.rooms[4]._id;
  assert.throws(() => check(changed), /matching room/);
  changed = structuredClone(schedule); changed.blocks[0].options[0].lecture.instructorId = id(999);
  assert.throws(() => check(changed), /roster/);
  assert.throws(() => check(schedule, [rows(f, Lecture)[0], { ...rows(f, Tutorial)[0], plannedStudentCount: 11 }]), /capacity/);
  assert.throws(() => check(schedule, [rows(f, Lecture)[0], { ...rows(f, Tutorial)[0], generationPolicy: { offDays: [schedule.blocks[0].lecture.day] } }]), /days off/);
});

test('declaration states expose unassigned, unpublished, unavailable, completed and closed registration', async (t) => {
  const f = electiveFixture(t);
  assert.equal((await getElectiveDeclaration(id(3), { asOf })).state, 'ELECTIVES_UNPUBLISHED');
  await generateElectives(f.cohort); await publishElectives(f.cohort);
  const assignment = rows(f, Assignment).pop(); assert.equal((await getElectiveDeclaration(id(3), { asOf })).state, 'NO_ASSIGNMENT'); rows(f, Assignment).push(assignment);
  for (const course of rows(f, Course).filter((row) => row.courseType === 'ELECTIVE')) course.prerequisites = [id(10)];
  assert.equal((await getElectiveDeclaration(id(3), { asOf })).state, 'NO_OPTIONS');
  for (const course of rows(f, Course)) course.prerequisites = [];
  assert.equal((await getElectiveDeclaration(id(3), { asOf: new Date('2026-10-16Z') })).state, 'REGISTRATION_CLOSED');
  rows(f, Course).push({ ...rows(f, Course)[1], _id: id(500), code: 'EXTRA' });
  for (const course of [id(11), id(12), id(13), id(500)]) rows(f, Record).push({ _id: id(600 + rows(f, Record).length), student: id(3), course, term: id(1), status: 'completed', grade: 'A' });
  const complete = await getElectiveDeclaration(id(3), { asOf }); assert.equal(complete.state, 'REQUIREMENT_FILLED'); assert.equal(complete.editable, false);
});

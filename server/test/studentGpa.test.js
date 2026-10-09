import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import AcademicRecord from '../models/academicRecordModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import Course from '../models/courseModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import User, { ROLES } from '../models/userModel.js';
import { calculateStudentGpa, academicStandingForGpa, GERMAN_GRADE_TENTHS } from '../config/studentGpa.js';
import { createCompletedAcademicRecord, setAcademicRecordGrade, addMakeupResult, dropAcademicRegistration, createEnrollments } from '../controllers/academicRecordWriteService.js';
import { createAcademicRecordGrade, updateAcademicRecordGrade } from '../controllers/academicRecordGradeController.js';
import gradeRoutes from '../routes/academicRecordGradeRoutes.js';
import { runStudentGpaBackfill } from '../backfillStudentGpa.js';
import { runRecordSeed, capTermGrades } from '../seedRecords.js';
import { approvePrerequisite, revokePrerequisite } from '../controllers/prerequisiteApprovalController.js';
import CourseOffering from '../models/courseOfferingModel.js';

const studentId = '111111111111111111111111';
const termId = '222222222222222222222222';
const majorId = '333333333333333333333333';
const courseId = '444444444444444444444444';
const secondCourseId = '555555555555555555555555';
const idOf = (value) => String(value?._id ?? value);
const id = () => String(new mongoose.Types.ObjectId());
const course = (_id = courseId, hours = 3) => ({ _id, lectureHours: hours, tutorialHours: 0, labHours: 0 });
const graded = (grade, hours = 3, status = 'completed') => ({ grade, status, course: course(courseId, hours) });
const response = () => ({ statusCode: 200, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
const fail = (error) => { throw error; };

test('GPA uses every grade in the supplied scale, including F, without rounding', () => {
  for (const [grade, tenths] of Object.entries(GERMAN_GRADE_TENTHS)) {
    assert.equal(calculateStudentGpa([graded(grade)]).gpa, tenths / 10);
  }
  const result = calculateStudentGpa([graded(' a+ ', 1), graded('D', 2)]);
  assert.equal(result.gpa, 87 / 30);
  assert.equal(result.isProbation, false);
  assert.equal(calculateStudentGpa([graded('D+', 7)]).isProbation, true);
  assert.equal(calculateStudentGpa([graded('D', 2), graded('D+', 1)]).isProbation, true);
});

test('standing compares unrounded GPA, includes exactly 3.7, and defaults ungraded students to Good Standing', () => {
  for (const [gpa, expected] of [[null, 'Good Standing'], [undefined, 'Good Standing'],
    [0.7, 'Good Standing'], [3.6999, 'Good Standing'], [3.7, 'Probation'], [3.7001, 'Probation'], [5, 'Probation']]) {
    assert.equal(academicStandingForGpa(gpa), expected);
  }
  const below = calculateStudentGpa([graded('D+', 10000), graded('C-', 1)]);
  assert.equal(below.gpa.toFixed(3), '3.700');
  assert.equal(below.isProbation, false);
  assert.equal(academicStandingForGpa(below.gpa), 'Good Standing');
  const above = calculateStudentGpa([graded('D+', 10000), graded('D', 1)]);
  assert.equal(above.gpa.toFixed(3), '3.700');
  assert.equal(above.isProbation, true);
  assert.equal(academicStandingForGpa(above.gpa), 'Probation');
  for (const invalid of [NaN, Infinity, '3.7', 0, 6]) assert.throws(() => academicStandingForGpa(invalid), { status: 409 });
});

test('new student documents initialize standing without inventing GPA or adding standing to staff', async () => {
  for (const role of ['normal_student', 'advising_student']) {
    const student = new User({ fullName: 'New Student', email: 'new@student.guc.edu.eg', password: 'test', role });
    await student.validate();
    assert.equal(student.academicStanding, 'Good Standing');
    assert.equal(student.gpa, undefined);
    student.gpa = 3.7;
    await student.validate();
    assert.equal(student.academicStanding, 'Probation');
    student.gpa = null;
    await student.validate();
    assert.equal(student.academicStanding, 'Good Standing');
  }
  const staff = new User({ fullName: 'Staff', email: 'staff@guc.edu.eg', password: 'test', role: 'staff' });
  await staff.validate();
  assert.equal(staff.academicStanding, undefined);
  const legacy = User.hydrate({ fullName: 'Legacy', email: 'legacy@student.guc.edu.eg', password: 'test', role: 'normal_student', gpa: 3.7 });
  assert.equal(legacy.academicStanding, undefined, 'Hydration must not hide a missing stored value');
  legacy.academicStanding = 'Academic Warning';
  await assert.rejects(legacy.validate(), /academicStanding/);
});

test('normal-student seed keeps all-D and all-D+ terms strictly below probation without changing safe terms', () => {
  for (const grade of ['D', 'D+']) {
    const rows = [{ code: 'ONE', grade, hours: 3 }, { code: 'TWO', grade, hours: 1 }];
    const totals = capTermGrades(rows);
    assert.ok(totals.weightedTenths < 37 * totals.hours);
    assert.ok(rows.some((row) => row.grade === 'C-'));
  }
  const safe = [{ code: 'ONE', grade: 'A', hours: 3 }, { code: 'TWO', grade: 'D', hours: 1 }];
  const before = structuredClone(safe);
  capTermGrades(safe);
  assert.deepEqual(safe, before);
});

test('only recognized completed grades contribute; each attempt and all hour components count', () => {
  const records = [graded('F'), graded('A', 1), graded('A+', 99, 'in-progress'),
    graded('A+', 99, 'unattended'), graded(undefined), graded('D-'), graded('I'), graded('toString')];
  assert.equal(calculateStudentGpa(records).gpa, 4);
  assert.equal(calculateStudentGpa([{
    status: 'completed', grade: 'B', course: { lectureHours: 1, tutorialHours: 2, labHours: 3 },
  }, graded('A', 3)]).gpa, 15 / 9);
  assert.deepEqual(calculateStudentGpa([]), { gpa: null, isProbation: false });
  assert.deepEqual(calculateStudentGpa([graded('unknown')]), { gpa: null, isProbation: false });
  for (const broken of [null, { lectureHours: 0, tutorialHours: 0, labHours: 0 }, { lectureHours: -1, tutorialHours: 2, labHours: 0 }]) {
    assert.throws(() => calculateStudentGpa([{ grade: 'A', status: 'completed', course: broken }]), { status: 409 });
  }
});

function fixture(t, options = {}) {
  t.mock.method(ElectiveDeclaration, 'updateMany', async () => ({ modifiedCount: 0 }));
  const state = {
    users: options.users ?? [{ _id: studentId, role: 'normal_student', major: majorId, currentSemester: 9, studentId: '58-1234' }],
    courses: options.courses ?? [course(), course(secondCourseId, 1)],
    terms: options.terms ?? [{ _id: termId, name: 'Winter 2026' }],
    records: options.records ?? [],
    approvals: options.approvals ?? [],
    transactions: 0, writes: [], failGpaWrite: false,
  };
  state.users = state.users.map((user, index) => ({ major: majorId, currentSemester: 9, studentId: '58-1234',
    fullName: `Fixture ${index}`, email: `fixture${index}@${['normal_student', 'advising_student'].includes(user.role) ? 'student.guc.edu.eg' : 'guc.edu.eg'}`, ...user }));
  const cloneRows = (rows) => rows.map((row) => ({ ...row, ...(row.advisingReasons ? { advisingReasons: [...row.advisingReasons] } : {}) }));
  let activeSession = null;
  function checkSession(session) { assert.equal(session, activeSession); assert.ok(session); }
  function query(resolve) {
    let populated = false;
    return {
      select() { return this; }, sort() { return this; }, lean() { return this; },
      populate() { populated = true; return this; },
      session(session) { if (session) checkSession(session); return this; },
      then(done, reject) { return Promise.resolve().then(() => resolve(populated)).then(done, reject); },
    };
  }
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({}));
  t.mock.method(PrerequisiteApproval, 'find', (filter) => query(() => state.approvals.filter((row) => !row.revokedAt
    && (filter.student.$in ?? [filter.student]).some((key) => idOf(row.student) === idOf(key)))));
  t.mock.method(PrerequisiteApproval, 'findById', (key) => query(() => {
    const row = state.approvals.find((entry) => idOf(entry) === idOf(key));
    return row ? new PrerequisiteApproval(row) : null;
  }));
  t.mock.method(PrerequisiteApproval.prototype, 'save', async function (settings) {
    checkSession(settings.session); const row = this.toObject();
    const index = state.approvals.findIndex((item) => idOf(item) === idOf(row));
    if (index < 0) state.approvals.push(row); else state.approvals[index] = row;
    return this;
  });
  t.mock.method(mongoose, 'startSession', async () => {
    const session = {
      async withTransaction(work, settings) {
        assert.equal(settings.readConcern.level, 'snapshot');
        assert.equal(settings.writeConcern.w, 'majority');
        const before = { users: cloneRows(state.users), records: cloneRows(state.records), terms: [...state.terms], approvals: cloneRows(state.approvals) };
        state.transactions += 1;
        activeSession = session;
        try { return await work(); }
        catch (error) { Object.assign(state, before); throw error; }
        finally { activeSession = null; }
      },
      async endSession() { assert.equal(activeSession, null); },
    };
    return session;
  });
  t.mock.method(User, 'find', (filter = {}) => query(() => cloneRows(state.users.filter((user) =>
    (!filter.role || (filter.role.$in ? filter.role.$in.includes(user.role) : user.role === filter.role))
    && (!filter._id?.$in || filter._id.$in.some((key) => idOf(key) === idOf(user)))))));
  t.mock.method(User, 'updateMany', async (filter, update, settings) => {
    checkSession(settings.session);
    assert.deepEqual(update, { $inc: { __v: 1 } });
    assert.equal(settings.timestamps, false);
    const users = state.users.filter((row) => filter._id.$in.some((key) => idOf(key) === idOf(row)) && filter.role.$in.includes(row.role));
    for (const user of users) user.__v = (user.__v ?? 0) + 1;
    state.onLock?.();
    state.writes.push('student-lock');
    return { matchedCount: users.length };
  });
  t.mock.method(User, 'bulkWrite', async (operations, settings) => {
    checkSession(settings.session);
    assert.equal(settings.ordered, true);
    if (state.failGpaWrite) throw new Error('Simulated GPA write failure');
    for (const { updateOne } of operations) Object.assign(state.users.find((row) => idOf(row) === idOf(updateOne.filter._id)), updateOne.update.$set);
    state.writes.push('gpa');
    return { matchedCount: operations.length };
  });
  t.mock.method(User, 'findOneAndUpdate', (filter, update, settings) => query(() => {
    checkSession(settings.session);
    assert.deepEqual(update, { $inc: { __v: 1 } });
    assert.equal(settings.timestamps, false);
    const user = state.users.find((row) => idOf(row) === idOf(filter._id) && filter.role.$in.includes(row.role));
    if (!user) return null;
    user.__v = (user.__v ?? 0) + 1;
    state.onLock?.();
    state.writes.push('student-lock');
    return { ...user };
  }));
  t.mock.method(User, 'updateOne', async (filter, update, settings) => {
    checkSession(settings.session);
    assert.equal(settings.runValidators, true);
    if (state.failGpaWrite) throw new Error('Simulated GPA write failure');
    Object.assign(state.users.find((row) => idOf(row) === idOf(filter._id)), update.$set);
    state.writes.push('gpa');
    return { matchedCount: 1 };
  });
  t.mock.method(AcademicRecord, 'find', (filter) => query((populated) => {
    state.writes.push('history-read');
    const ids = filter.student.$in ?? [filter.student];
    return state.records.filter((row) => ids.some((key) => idOf(key) === idOf(row.student)) && (!filter.course || idOf(row.course) === idOf(filter.course))).map((row) => ({
      ...row, ...(populated ? { course: state.courses.find((entry) => idOf(entry) === idOf(row.course)) ?? null } : {}),
    }));
  }));
  t.mock.method(AcademicRecord, 'findById', (key) => query(() => {
    const row = state.records.find((record) => idOf(record) === idOf(key));
    return row ? new AcademicRecord(row) : null;
  }));
  t.mock.method(AcademicRecord.prototype, 'save', async function (settings) {
    checkSession(settings.session);
    const row = this.toObject();
    const keyOf = (entry) => [entry.student, entry.course, entry.term].map(idOf).join(':');
    if (state.records.some((entry) => idOf(entry) !== idOf(row) && keyOf(entry) === keyOf(row))) {
      throw Object.assign(new Error('Duplicate academic record'), { code: 11000 });
    }
    const index = state.records.findIndex((entry) => idOf(entry) === idOf(row));
    if (index < 0) state.records.push(row);
    else state.records[index] = row;
    state.writes.push('record');
    return this;
  });
  t.mock.method(AcademicRecord, 'insertMany', async (rows, settings) => {
    for (const row of rows) await new AcademicRecord(row).save(settings);
  });
  t.mock.method(AcademicRecord, 'createIndexes', async () => []);
  t.mock.method(Major, 'exists', () => query(() => true));
  t.mock.method(Major, 'find', () => query(() => [...new Set(state.users.map((user) => idOf(user.major)))].map((_id) => ({ _id, requiredElectivesBySemester: [] }))));
  t.mock.method(Course, 'exists', (filter) => query(() => state.courses.some((row) => idOf(row) === idOf(filter._id))));
  t.mock.method(Course, 'find', () => query(() => cloneRows(state.courses)));
  t.mock.method(AcademicTerm, 'findById', (key) => query(() => state.terms.find((row) => idOf(row) === idOf(key)) ?? null));
  t.mock.method(AcademicRecord, 'deleteOne', async (filter, settings) => { checkSession(settings.session); state.records = state.records.filter((row) => idOf(row) !== idOf(filter._id)); return { deletedCount: 1 }; });
  t.mock.method(AcademicTerm, 'exists', (filter) => query(() => state.terms.some((row) => idOf(row) === idOf(filter._id))));
  t.mock.method(AcademicTerm, 'find', (filter) => query(() => state.terms.filter((row) => (!filter?.name || (filter.name.$in ? filter.name.$in.includes(row.name) : row.name === filter.name))
    && (!filter?._id?.$in || filter._id.$in.some((key) => idOf(row) === idOf(key))))));
  t.mock.method(AcademicTerm, 'createIndexes', async () => []);
  t.mock.method(AcademicTerm, 'insertMany', async (rows, settings) => {
    checkSession(settings.session);
    state.terms.push(...rows);
  });
  return state;
}

test('creating a completed grade locks the student and persists the full weighted GPA in one transaction', async (t) => {
  const state = fixture(t, { records: [{ _id: id(), student: studentId, course: courseId, term: termId, status: 'completed', grade: 'A+' }] });
  const result = await createCompletedAcademicRecord({ studentId, courseId: secondCourseId, termId, grade: ' d ' });
  assert.equal(result.record.status, 'completed');
  assert.equal(result.record.grade, 'D');
  assert.equal(result.student.gpa, 61 / 40);
  assert.equal(state.users[0].gpa, result.student.gpa);
  assert.equal(result.student.academicStanding, 'Good Standing');
  assert.equal(state.users[0].academicStanding, result.student.academicStanding);
  assert.deepEqual(state.writes, ['student-lock', 'history-read', 'record', 'history-read', 'gpa']);
  assert.equal(state.transactions, 1);
});

test('a new GPA above 3.7 converts normal students to advising with PROBATION', async (t) => {
  const state = fixture(t);
  const result = await createCompletedAcademicRecord({ studentId, courseId, termId, grade: 'F' });
  assert.equal(result.student.gpa, 5);
  assert.equal(result.student.academicStanding, 'Probation');
  assert.equal(result.student.role, 'advising_student');
  assert.deepEqual(result.student.advisingReasons, ['PROBATION']);
  assert.equal(state.users[0].role, 'advising_student');
  assert.deepEqual(state.users[0].advisingReasons, ['PROBATION']);
});

test('a first late enrollment retains the expected origin of a previously unregistered course', async (t) => {
  const originId = id();
  fixture(t, { users: [{ _id: studentId, role: 'normal_student', studentId: '67-1234', currentSemester: 3 }],
    courses: [{ ...course(), code: 'COURSE101', courseType: 'CORE', majors: [majorId], recommendedSemesters: [{ major: majorId, semester: 1 }] }],
    terms: [{ _id: originId, name: 'Winter 2025', termStart: new Date('2025-09-01Z'), termEnd: new Date('2026-01-15Z') },
      { _id: termId, name: 'Winter 2026', isActive: true, termStart: new Date('2026-09-01Z'), termEnd: new Date('2027-01-15Z') },
      { _id: id(), name: 'Summer Makeup 2026', termStart: new Date('2026-08-01Z'), termEnd: new Date('2026-08-31Z'), makeupAttemptNumber: 2, makeupForTerms: [originId] },
      { _id: id(), name: 'Summer Makeup 2027', termStart: new Date('2027-08-01Z'), termEnd: new Date('2027-08-31Z'), makeupAttemptNumber: 2, makeupForTerms: [termId] }] });
  const result = await createCompletedAcademicRecord({ studentId, courseId, termId, grade: 'F' }, { asOf: new Date('2026-10-09Z') });
  assert.equal(String(result.record.originTermId), originId);
  assert.equal(result.student.advisingEvidence[0].originTerm, 'Winter 2025');
  assert.equal(result.student.advisingEvidence[0].overdue, true);
});

test('grade assignment completes an existing record, corrections recalculate GPA, and advising conversion is not reversed', async (t) => {
  const recordId = id();
  const state = fixture(t, { records: [{ _id: recordId, student: studentId, course: courseId, term: termId, status: 'in-progress' }] });
  const probation = await setAcademicRecordGrade(recordId, 'D');
  assert.equal(probation.student.gpa, 4);
  assert.equal(probation.student.academicStanding, 'Probation');
  assert.equal(probation.record.status, 'completed');
  const corrected = await setAcademicRecordGrade(recordId, 'A+');
  assert.equal(corrected.student.gpa, 0.7);
  assert.equal(corrected.student.academicStanding, 'Good Standing');
  assert.equal(corrected.student.role, 'advising_student');
  assert.deepEqual(corrected.student.advisingReasons, []);
  assert.equal(state.users[0].classificationHistory.at(-1).previousReasons[0], 'PROBATION');
  assert.equal(state.records.length, 1);
});

test('exactly 3.7 converts a normal student; existing advising reasons survive grade entry', async (t) => {
  const state = fixture(t);
  const result = await createCompletedAcademicRecord({ studentId, courseId, termId, grade: 'D+' });
  assert.equal(result.student.gpa, 3.7);
  assert.equal(result.student.academicStanding, 'Probation');
  assert.equal(result.student.role, 'advising_student');
  assert.deepEqual(result.student.advisingReasons, ['PROBATION']);
  state.users[0].role = 'advising_student';
  state.users[0].advisingReasons = ['TRANSFER'];
  const updated = await setAcademicRecordGrade(result.record.id, 'F');
  assert.equal(updated.student.gpa, 5);
  assert.deepEqual(updated.student.advisingReasons, ['PROBATION', 'TRANSFER']);
});

test('duplicates, broken references and failed GPA writes roll back the grade and user writes', async (t) => {
  const state = fixture(t);
  const body = { studentId, courseId, termId, grade: 'A' };
  await createCompletedAcademicRecord(body);
  const before = { ...state.users[0] };
  await assert.rejects(createCompletedAcademicRecord(body), { code: 11000 });
  assert.equal(state.records.length, 1);
  assert.deepEqual(state.users[0], before);
  await assert.rejects(createCompletedAcademicRecord({ ...body, courseId: id() }), { status: 404 });
  await assert.rejects(createCompletedAcademicRecord({ ...body, termId: id() }), { status: 404 });
  await assert.rejects(createCompletedAcademicRecord({ ...body, studentId: id() }), { status: 404 });
  await assert.rejects(setAcademicRecordGrade(id(), 'A'), { status: 404 });
  state.failGpaWrite = true;
  await assert.rejects(createCompletedAcademicRecord({ ...body, courseId: secondCourseId, grade: 'F' }), /Simulated GPA write failure/);
  assert.equal(state.records.length, 1);
  assert.deepEqual(state.users[0], before);
});

test('grade endpoint guards require authentication and permit only administrators', () => {
  const guards = gradeRoutes.stack.filter((layer) => !layer.route);
  assert.equal(guards[0].handle.name, 'requireAuth');
  for (const role of ROLES) {
    let passed = false;
    const res = response();
    guards[1].handle({ user: { role } }, res, () => { passed = true; });
    assert.equal(passed, role === 'administrator');
    assert.equal(res.statusCode, role === 'administrator' ? 200 : 403);
  }
  const res = response();
  guards[1].handle({}, res, () => assert.fail('Unauthenticated grade entry must fail'));
  assert.equal(res.statusCode, 401);
  assert.deepEqual(gradeRoutes.stack.filter((layer) => layer.route).map((layer) => layer.route.path), ['/', '/enrollments', '/:recordId/makeups', '/:recordId', '/:recordId/grade']);
});

test('grade API validates requests, normalizes scale grades, and reports duplicate records as 409', async (t) => {
  const state = fixture(t);
  const body = { studentId, courseId, termId, grade: ' a- ' };
  for (const invalid of [undefined, {}, { ...body, grade: 'D-' }, { ...body, grade: '5' }, { ...body, studentId: 'bad' }, { ...body, gpa: 1 }]) {
    const res = response();
    await createAcademicRecordGrade({ body: invalid }, res, fail);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(state.transactions, 0);
  const res = response();
  await createAcademicRecordGrade({ body }, res, fail);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.record.grade, 'A-');
  const duplicate = response();
  await createAcademicRecordGrade({ body }, duplicate, fail);
  assert.equal(duplicate.statusCode, 409);
  for (const [recordId, patchBody] of [['bad', { grade: 'A' }], [idOf(res.body.record.id), { grade: 'D-', status: 'completed' }]]) {
    const invalid = response();
    await updateAcademicRecordGrade({ params: { recordId }, body: patchBody }, invalid, fail);
    assert.equal(invalid.statusCode, 400);
  }
  const patched = response();
  await updateAcademicRecordGrade({ params: { recordId: idOf(res.body.record.id) }, body: { grade: ' b+ ' } }, patched, fail);
  assert.equal(patched.statusCode, 200);
  assert.equal(patched.body.student.gpa, 1.7);
});

test('GPA backfill previews all students, applies probation classification, and has no writes on rerun', async (t) => {
  const advisingId = id();
  const emptyId = id();
  const state = fixture(t, {
    users: [{ _id: studentId, role: 'normal_student' }, { _id: advisingId, role: 'advising_student', advisingReasons: ['TRANSFER'] }, { _id: emptyId, role: 'normal_student' }],
    records: [
      { _id: id(), student: studentId, course: courseId, term: termId, status: 'completed', grade: 'F' },
      { _id: id(), student: advisingId, course: courseId, term: termId, status: 'completed', grade: 'B+' },
    ],
  });
  const preview = await runStudentGpaBackfill({ log() {} });
  assert.deepEqual(preview, { students: 3, updated: 3, converted: 1, applied: false });
  assert.equal(state.transactions, 0);
  assert.equal(state.users[0].gpa, undefined);
  await runStudentGpaBackfill({ apply: true, log() {} });
  assert.equal(state.users[0].role, 'advising_student');
  assert.deepEqual(state.users[0].advisingReasons, ['PROBATION']);
  assert.equal(state.users[1].gpa, 1.7);
  assert.equal(state.users[2].gpa, null);
  assert.deepEqual(state.users.map((user) => user.academicStanding), ['Probation', 'Good Standing', 'Good Standing']);
  const before = state.users.map((user) => ({ ...user }));
  const rerun = await runStudentGpaBackfill({ apply: true, log() {} });
  assert.equal(rerun.updated, 0);
  assert.equal(rerun.converted, 0);
  assert.equal(state.transactions, 1);
  assert.deepEqual(state.users, before);
});

test('backfill preflights every GPA before writing and rolls back if a write fails', async (t) => {
  const state = fixture(t, { records: [{ _id: id(), student: studentId, course: id(), term: termId, status: 'completed', grade: 'A' }] });
  await assert.rejects(runStudentGpaBackfill({ apply: true, log() {} }), { status: 409 });
  assert.equal(state.transactions, 0);
  state.records[0].course = courseId;
  state.failGpaWrite = true;
  await assert.rejects(runStudentGpaBackfill({ apply: true, log() {} }), /Simulated GPA write failure/);
  assert.equal(state.users[0].gpa, undefined);
  assert.equal(state.users[0].__v, undefined);
});

test('backfill includes inactive students at exactly 3.7 and leaves staff untouched', async (t) => {
  const staffId = id();
  const state = fixture(t, {
    users: [{ _id: studentId, role: 'normal_student', isActive: false, gpa: 3.7 },
      { _id: staffId, role: 'staff', isActive: true }],
    records: [{ _id: id(), student: studentId, course: courseId, term: termId, status: 'completed', grade: 'D+' }],
  });
  const staffBefore = { ...state.users[1] };
  const preview = await runStudentGpaBackfill({ log() {} });
  assert.deepEqual(preview, { students: 1, updated: 1, converted: 1, applied: false });
  assert.equal(state.users[0].academicStanding, undefined);
  await runStudentGpaBackfill({ apply: true, log() {} });
  assert.equal(state.users[0].academicStanding, 'Probation');
  assert.equal(state.users[0].role, 'advising_student');
  assert.equal(state.users[0].isActive, false);
  assert.deepEqual(state.users[0].advisingReasons, ['PROBATION']);
  assert.deepEqual(state.users[1], staffBefore);
});

test('backfill rereads grades after acquiring the student lock instead of persisting stale preview standing', async (t) => {
  const state = fixture(t, { records: [{ _id: id(), student: studentId, course: courseId, term: termId, status: 'completed', grade: 'D+' }] });
  state.onLock = () => { state.records[0].grade = 'A'; };
  await runStudentGpaBackfill({ apply: true, log() {} });
  assert.equal(state.users[0].gpa, 1);
  assert.equal(state.users[0].academicStanding, 'Good Standing');
  assert.equal(state.users[0].role, 'normal_student');
  assert.deepEqual(state.users[0].advisingReasons ?? [], []);
});

test('removing the final graded record resets GPA and standing without automatically reverting advising role', async (t) => {
  const state = fixture(t);
  const result = await createCompletedAcademicRecord({ studentId, courseId, termId, grade: 'D+' });
  assert.equal(result.student.academicStanding, 'Probation');
  await assert.rejects(dropAcademicRegistration(result.record.id), /Only ungraded registrations can be dropped/);
  // Simulate an administrative history repair, then reconcile derived fields.
  state.records = [];
  await runStudentGpaBackfill({ apply: true, log() {} });
  assert.equal(state.users[0].gpa, null);
  assert.equal(state.users[0].academicStanding, 'Good Standing');
  assert.equal(state.users[0].role, 'advising_student');
  assert.deepEqual(state.users[0].advisingReasons, []);
});

test('normal-student record seeding persists GPA, leaves Winter 2026 intact and has no writes on rerun', async (t) => {
  const currentTerm = new AcademicTerm({
    _id: termId, name: 'Winter 2026', isActive: true, isArchived: false,
    termStart: new Date('2026-09-05Z'), termEnd: new Date('2027-01-15Z'),
    teachingStart: new Date('2026-09-12Z'), teachingEnd: new Date('2026-12-11Z'),
    advisingStart: new Date('2026-09-06Z'), advisingEnd: new Date('2026-09-15Z'),
    scheduleSwapStart: new Date('2026-09-08Z'), scheduleSwapEnd: new Date('2026-09-11Z'),
  });
  const originalWinter = currentTerm.toObject();
  const courses = Array.from({ length: 100 }, (_, index) => ({
    ...course((index + 1).toString(16).padStart(24, '0')), code: `COURSE${index + 1}`,
    courseType: 'CORE', isArchived: false, majors: [majorId],
    recommendedSemesters: [{ major: majorId, semester: index % 9 + 1 }],
  }));
  const state = fixture(t, { courses, terms: [currentTerm] });
  const originalDb = mongoose.connection.db;
  mongoose.connection.db = { databaseName: 'mock', collection(name) {
    assert.equal(name, 'majors');
    return { find() { return { async toArray() { return [{ _id: majorId }]; } }; } };
  } };
  t.after(() => { mongoose.connection.db = originalDb; });
  const preview = await runRecordSeed({ log() {} });
  assert.equal(preview.recordsCreated, 100);
  assert.equal(preview.gpasUpdated, 1);
  assert.equal(state.transactions, 0);
  await runRecordSeed({ apply: true, log() {} });
  assert.equal(state.records.length, 100);
  assert.equal(state.terms.length, 9);
  const expectedGpa = calculateStudentGpa(state.records.map((record) => ({ ...record, course: courses.find((entry) => idOf(entry) === idOf(record.course)) }))).gpa;
  assert.equal(state.users[0].gpa, expectedGpa);
  assert.ok(state.users[0].gpa < 3.7);
  assert.equal(state.users[0].academicStanding, 'Good Standing');
  assert.equal(state.users[0].role, 'normal_student');
  assert.ok(state.records.every((record) => record.status === 'completed' && record.grade !== 'F'));
  assert.deepEqual(currentTerm.toObject(), originalWinter);
  const version = state.users[0].__v;
  const rerun = await runRecordSeed({ apply: true, log() {} });
  assert.equal(rerun.recordsCreated, 0);
  assert.equal(rerun.gpasUpdated, 0);
  assert.equal(state.transactions, 1);
  assert.equal(state.users[0].__v, version);
  // A catalogue edit between preflight and the transaction must not invalidate
  // the GPA ceilings or leave a partial seed/GPA update committed.
  delete state.users[0].gpa;
  const differentGrade = state.records.find((record) => GERMAN_GRADE_TENTHS[record.grade] / 10 !== expectedGpa);
  const changedCourse = courses.find((entry) => idOf(entry) === idOf(differentGrade.course));
  state.onLock = () => { changedCourse.lectureHours += 5; };
  await assert.rejects(runRecordSeed({ apply: true, log() {} }), /Course hours changed since preflight/);
  assert.equal(state.users[0].gpa, undefined);
  assert.equal(state.users[0].role, 'normal_student');
  assert.equal(state.users[0].__v, version);
  assert.equal(state.records.length, 100);
});

function assessmentTerms() {
  return [
    { _id: termId, name: 'Winter 2025', termStart: new Date('2025-09-01Z'), termEnd: new Date('2026-01-15Z') },
    { _id: '666666666666666666666666', name: 'Spring Makeup 2026', termStart: new Date('2026-02-01Z'), termEnd: new Date('2026-02-15Z'), makeupAttemptNumber: 1, makeupForTerms: [termId] },
    { _id: '777777777777777777777777', name: 'Summer Makeup 2026', termStart: new Date('2026-08-01Z'), termEnd: new Date('2026-08-31Z'), makeupAttemptNumber: 2, makeupForTerms: [termId] },
  ];
}

test('makeups replace effective grade once, preserve assessments, and grade corrections are audited', async (t) => {
  const state = fixture(t, { terms: assessmentTerms() });
  const original = await createCompletedAcademicRecord({ studentId, courseId, termId, grade: 'F', courseworkGrade: 'D' });
  const first = await addMakeupResult(original.record.id, { attemptNumber: 1, termId: state.terms[1]._id, grade: 'FA' });
  assert.equal(first.student.gpa, 5); assert.equal(state.records.length, 1);
  assert.equal(first.student.academicStanding, 'Probation');
  assert.equal(first.record.assessmentHistory.length, 2);
  const second = await addMakeupResult(original.record.id, { attemptNumber: 2, termId: state.terms[2]._id, grade: 'B' });
  assert.equal(second.student.gpa, 2); assert.equal(second.record.assessmentHistory.length, 3);
  assert.equal(second.student.academicStanding, 'Good Standing');
  assert.equal(idOf(second.record.termId), termId);
  const corrected = await setAcademicRecordGrade(original.record.id, 'A', { actorId: studentId });
  assert.equal(corrected.record.gradeCorrections[0].oldGrade, 'B');
  assert.equal(corrected.record.gradeCorrections[0].newGrade, 'A');
  assert.equal(corrected.record.assessmentHistory.at(-1).grade, 'A');
  assert.equal(corrected.student.gpa, 1);
});

test('makeup validation rejects ineligible grades, wrong origins, future terms and repeated attempts atomically', async (t) => {
  const state = fixture(t, { terms: assessmentTerms() });
  const body = { studentId, courseId, termId, grade: 'ABS' };
  const original = await createCompletedAcademicRecord(body);
  const attempt = { attemptNumber: 1, termId: state.terms[1]._id, grade: 'F' };
  await assert.rejects(addMakeupResult(original.record.id, attempt), { status: 409 });
  await setAcademicRecordGrade(original.record.id, 'FC');
  await assert.rejects(addMakeupResult(original.record.id, attempt), { status: 409 });
  await setAcademicRecordGrade(original.record.id, 'FX');
  await assert.rejects(addMakeupResult(original.record.id, { ...attempt, termId }), { status: 400 });
  await assert.rejects(addMakeupResult(original.record.id, attempt, { asOf: new Date('2026-01-01Z') }), { status: 409 });
  state.failGpaWrite = true;
  await assert.rejects(addMakeupResult(original.record.id, { ...attempt, grade: 'A' }), /Simulated/);
  assert.equal(state.records[0].grade, 'FX');
  state.failGpaWrite = false;
  await addMakeupResult(original.record.id, attempt);
  await assert.rejects(addMakeupResult(original.record.id, attempt), { status: 409 });
  await assert.rejects(createCompletedAcademicRecord({ ...body, termId: state.terms[1]._id }), { status: 400 });
});

test('registration and early drop enforce deadlines without creating a failure grade', async (t) => {
  const term = { _id: termId, name: 'Winter 2026', termStart: new Date('2026-09-05Z'), termEnd: new Date('2027-01-15Z'), teachingStart: new Date('2026-09-12Z') };
  const registeredCourse = { ...course(), majors: [majorId], prerequisites: [], corequisites: [] };
  const state = fixture(t, { terms: [term], courses: [registeredCourse] });
  const result = await createCompletedAcademicRecord({ studentId, courseId, termId, status: 'in-progress' }, { asOf: new Date('2026-09-15Z') });
  assert.equal(result.student.gpa, null); assert.equal(result.record.grade, undefined);
  assert.equal(result.student.academicStanding, 'Good Standing');
  await assert.rejects(dropAcademicRegistration(result.record.id, { asOf: new Date('2026-10-04Z') }), { status: 409 });
  const dropped = await dropAcademicRegistration(result.record.id, { asOf: new Date('2026-09-20Z') });
  assert.equal(dropped.deletedCount, 1); assert.equal(state.records.length, 0); assert.equal(dropped.student.gpa, null);
  await assert.rejects(createCompletedAcademicRecord({ studentId, courseId, termId, status: 'in-progress' }, { asOf: new Date('2026-10-01Z') }), { status: 409 });
});

test('concurrent corequisite enrollment is atomic and failed prerequisites still require approval', async (t) => {
  const term = { _id: termId, name: 'Winter 2026', termStart: new Date('2026-09-05Z'), termEnd: new Date('2027-01-15Z'), teachingStart: new Date('2026-09-12Z') };
  const courses = [{ ...course(), majors: [majorId], prerequisites: [], corequisites: [secondCourseId] },
    { ...course(secondCourseId), majors: [majorId], prerequisites: [], corequisites: [courseId] }];
  const state = fixture(t, { terms: [term], courses });
  const options = { asOf: new Date('2026-09-15Z') };
  await assert.rejects(createEnrollments({ studentId, termId, courseIds: [courseId] }, options), { status: 409 });
  assert.equal(state.records.length, 0);
  const result = await createEnrollments({ studentId, termId, courseIds: [courseId, secondCourseId] }, options);
  assert.equal(result.records.length, 2); assert.equal(result.student.gpa, null);
});

test('assigned-advisor coursework approvals reject other actors and retain revocation history', async (t) => {
  const advisorId = '888888888888888888888888';
  const state = fixture(t, { users: [{ _id: studentId, role: 'advising_student', assignedAdvisor: advisorId }],
    courses: [{ ...course(), majors: [majorId], prerequisites: [] }, { ...course(secondCourseId), majors: [majorId], prerequisites: [courseId] }],
    terms: [{ _id: termId, name: 'Winter 2026', termStart: new Date('2026-09-01Z') }],
    records: [{ _id: id(), student: studentId, course: courseId, term: termId, status: 'completed', grade: 'FF', courseworkGrade: 'D' }] });
  const body = { studentId, courseId: secondCourseId, prerequisiteId: courseId, termId, basis: 'PASSING_COURSEWORK' };
  const wrong = response();
  await approvePrerequisite({ user: { _id: id(), role: 'advisor' }, body }, wrong, fail);
  assert.equal(wrong.statusCode, 403); assert.equal(state.approvals.length, 0);
  const granted = response();
  await approvePrerequisite({ user: { _id: advisorId, role: 'advisor' }, body }, granted, fail);
  assert.equal(granted.statusCode, 201); assert.equal(state.approvals.length, 1);
  const denied = response();
  await revokePrerequisite({ user: { _id: id(), role: 'advisor' }, params: { approvalId: idOf(granted.body.approval) } }, denied, fail);
  assert.equal(denied.statusCode, 403);
  const revoked = response();
  await revokePrerequisite({ user: { _id: advisorId, role: 'advisor' }, params: { approvalId: idOf(granted.body.approval) } }, revoked, fail);
  assert.equal(revoked.statusCode, 200); assert.ok(state.approvals[0].revokedAt);
});

test('instructor exemption requires the actual offering lecturer', async (t) => {
  const actorId = '888888888888888888888888';
  fixture(t, { courses: [{ ...course(), majors: [majorId] }, { ...course(secondCourseId), majors: [majorId], prerequisites: [courseId] }],
    terms: [{ _id: termId, name: 'Winter 2026' }] });
  let instructors = [{ userId: actorId, instructorType: 'TA Tutorial' }];
  t.mock.method(CourseOffering, 'findOne', () => ({ session: async () => ({ instructors }) }));
  const body = { studentId, courseId: secondCourseId, prerequisiteId: courseId, termId, basis: 'INSTRUCTOR_EXEMPTION' };
  const user = { _id: actorId, role: 'staff' };
  const denied = response(); await approvePrerequisite({ body, user }, denied, fail); assert.equal(denied.statusCode, 403);
  instructors = [{ userId: actorId, instructorType: 'Lecturer' }];
  const granted = response(); await approvePrerequisite({ body, user }, granted, fail); assert.equal(granted.statusCode, 201);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import studentDataRoutes from '../routes/studentDataRoutes.js';
import { authenticate } from '../config/authMiddleware.js';
import User from '../models/userModel.js';
import Major from '../models/majorModel.js';
import Course from '../models/courseModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import LectureTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialTemplate from '../models/tutorialScheduleTemplateModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';

// Run with: node --import ./test/noDatabase.js --test test/req61.test.js
const CALLER = '111111111111111111111111';
const STUDENT = '222222222222222222222222';
const MAJOR = '333333333333333333333333';
const OTHER = '444444444444444444444444';
const SECRET = 'req61-isolated-test-secret';
const PASSING = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D'];
const NONE = { failedCourses: [], unattendedCourses: [] };
const id = (n) => String(n).padStart(24, 'c');
const course = (n, semester, extra = {}) => ({
  _id: id(n), code: `CSEN ${n}`, name: `Course ${n}`, courseType: 'CORE', isArchived: false,
  majors: [MAJOR], recommendedSemesters: [{ major: MAJOR, semester }], ...extra,
});
const elective = (n, semester, extra = {}) => course(n, semester, { courseType: 'ELECTIVE', ...extra });
const term = (n, name, start, end, extra = {}) => ({ _id: id(n), name, termStart: new Date(start), termEnd: new Date(end), ...extra });
const WINTER_2024 = term(1001, 'Winter 2024', '2024-09-01Z', '2025-01-15Z');
const WINTER_2025 = term(1002, 'Winter 2025', '2025-09-01Z', '2026-01-15Z');
const ACTIVE_TERM = term(1003, 'Winter 2026', '2026-09-01Z', '2027-01-15Z', { isActive: true, isArchived: false });
const SUMMER_2025 = term(1004, 'Summer Round 1 2025', '2025-07-01Z', '2025-07-15Z');
const MAKEUP_2025 = term(1005, 'Summer Makeup 2025', '2025-08-01Z', '2025-08-31Z');
let recordNumber = 10000;
const rec = (courseDoc, status, grade, extra = {}) => ({ _id: id(recordNumber++), course: courseDoc._id, status, grade,
  term: status === 'in-progress' ? ACTIVE_TERM : WINTER_2024, ...extra });
const failed = (courseDoc, grade, name = courseDoc.name) => ({ id: courseDoc._id, code: courseDoc.code, name, grade });
const unattended = (courseDoc) => ({ id: courseDoc._id, code: courseDoc.code, name: courseDoc.name });
const listsOf = ({ failedCourses = [], unattendedCourses = [] }) => ({ failedCourses, unattendedCourses });

function assignCourses(state, courses) {
  state.assignment = { student: STUDENT, academicTerm: state.activeTerm._id, major: MAJOR,
    semesterNumber: state.student.currentSemester, groupNumber: 2, tutorialNumber: 3 };
  state.offerings = courses.map((entry, index) => ({ _id: id(20000 + index), course: {
    ...entry, lectureHours: 2, tutorialHours: 2, labHours: 0,
  } }));
  const template = { ...state.assignment };
  const cell = (offering, componentType) => ({ everyWeek: {
    courseOffering: offering._id, componentType, room: id(30000),
  } });
  state.lectureTemplate = { ...template, _id: id(40000), tutorialNumber: undefined,
    saturday: state.offerings.slice(0, 1).map((offering) => cell(offering, 'LECTURE')) };
  state.tutorialTemplate = { ...template, _id: id(40001),
    sunday: state.offerings.slice(1).map((offering) => cell(offering, 'TUTORIAL')) };
}

function setup(t) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  // Fail immediately on any real connection, query or write.
  const forbidden = () => { throw new Error('Database access is forbidden in Req #61 tests'); };
  t.mock.method(mongoose, 'connect', forbidden);
  t.mock.method(mongoose, 'createConnection', forbidden);
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);
  for (const model of [User, Major, Course, AcademicRecord, AcademicTerm, StudentSchedule,
    LectureTemplate, TutorialTemplate, CourseOffering, Room]) {
    for (const method of ['create', 'insertMany', 'bulkWrite', 'updateOne', 'updateMany', 'replaceOne',
      'findOneAndUpdate', 'findByIdAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndDelete']) {
      if (typeof model[method] === 'function') t.mock.method(model, method, forbidden);
    }
  }

  const state = {
    caller: { _id: CALLER, role: 'advisor', isActive: true, tokenVersion: 0 },
    student: { _id: STUDENT, role: 'advising_student', major: MAJOR, currentSemester: 7, assignedAdvisor: OTHER },
    major: {}, // requiredElectivesBySemester absent: not configured
    courses: [],
    records: [],
    activeTerm: ACTIVE_TERM,
    assignment: null,
    offerings: [],
    reads: { target: 0, major: 0, courses: 0, records: 0 },
  };
  t.mock.method(User, 'findById', (userId) => ({ select: async (fields) => {
    if (fields === '+tokenVersion') {
      assert.equal(String(userId), CALLER);
      return state.caller;
    }
    assert.equal(fields, 'role major currentSemester');
    assert.equal(String(userId), STUDENT);
    state.reads.target += 1;
    return state.student;
  } }));
  t.mock.method(Major, 'findById', (majorId) => ({ select: async (fields) => {
    assert.equal(fields, 'requiredElectivesBySemester');
    assert.equal(String(majorId), String(state.student.major));
    state.reads.major += 1;
    return state.major;
  } }));
  // Simulate only the asserted filters; this does not verify MongoDB's query engine.
  const majorCourses = () => state.courses.filter((entry) => entry.majors.includes(MAJOR));
  t.mock.method(Course, 'find', (filter) => ({ select: async (fields) => {
    assert.deepEqual(filter, { majors: MAJOR });
    assert.equal(fields, '_id code name courseType isArchived recommendedSemesters');
    state.reads.courses += 1;
    return majorCourses();
  } }));
  t.mock.method(AcademicRecord, 'find', (filter) => ({ select(fields) {
    assert.equal(fields, 'course status grade term courseworkGrade assessmentHistory gradeCorrections');
    const ids = majorCourses().map((entry) => entry._id);
    assert.deepEqual(filter, { student: STUDENT, course: { $in: ids } });
    state.reads.records += 1;
    return this;
  }, populate(fields, selectedFields) {
    assert.equal(fields, 'term assessmentHistory.term');
    assert.equal(selectedFields, 'name termStart termEnd');
    return this;
  }, then(resolve, reject) {
    const ids = majorCourses().map((entry) => entry._id);
    return Promise.resolve(state.records.filter((entry) => ids.includes(entry.course))).then(resolve, reject);
  } }));
  t.mock.method(AcademicTerm, 'findOne', (filter) => ({ select: async (fields) => {
    assert.deepEqual(filter, { isActive: true, isArchived: false });
    assert.equal(fields, '_id name makeupAttemptNumber');
    return state.activeTerm;
  } }));
  t.mock.method(StudentSchedule, 'findOne', (filter) => ({ lean: async () => {
    assert.deepEqual(filter, { student: STUDENT, academicTerm: state.activeTerm._id });
    return state.assignment;
  } }));
  const cohort = () => ({ academicTerm: state.activeTerm._id, major: MAJOR,
    semesterNumber: state.student.currentSemester, groupNumber: state.assignment.groupNumber });
  t.mock.method(LectureTemplate, 'findOne', (filter) => ({ lean: async () => {
    assert.deepEqual(filter, cohort());
    return state.lectureTemplate;
  } }));
  t.mock.method(TutorialTemplate, 'findOne', (filter) => ({ lean: async () => {
    assert.deepEqual(filter, { ...cohort(), tutorialNumber: state.assignment.tutorialNumber });
    return state.tutorialTemplate;
  } }));
  t.mock.method(CourseOffering, 'find', (filter) => ({ populate(fields) {
    assert.equal(fields, 'course');
    return this;
  }, lean: async () => {
    assert.deepEqual(filter, { _id: { $in: state.offerings.map((entry) => entry._id) } });
    return state.offerings;
  } }));
  t.mock.method(Room, 'find', (filter) => ({ lean: async () => {
    assert.deepEqual(filter, { _id: { $in: [id(30000)] } });
    return [];
  } }));
  t.mock.method(Major, 'find', (filter) => ({ select(fields) {
    assert.equal(fields, 'name');
    return this;
  }, lean: async () => {
    assert.deepEqual(filter, { _id: { $in: [MAJOR] } });
    return [{ _id: MAJOR, name: 'Test major' }];
  } }));

  const token = jwt.sign({ sub: CALLER, ver: 0 }, SECRET);
  function request({ studentId = STUDENT, authorization = `Bearer ${token}` } = {}) {
    return new Promise((resolve, reject) => {
      const req = { method: 'GET', url: `/${studentId}/mandatory-courses`,
        get: (name) => (name.toLowerCase() === 'authorization' ? authorization : undefined) };
      const res = { statusCode: 200,
        status(code) { this.statusCode = code; return this; },
        json(body) { resolve({ status: this.statusCode, body: JSON.parse(JSON.stringify(body)) }); return this; } };
      Promise.resolve(authenticate(req, res, () => {
        studentDataRoutes.handle(req, res, (error) => reject(error ?? new Error('Unhandled Req #61 request')));
      })).catch(reject);
    });
  }
  return { state, request };
}

// Calendar chronology, not database return order, determines the latest result.
async function mandatory(t, { semester = 7, courses, records = [], major = {}, activeTerm = ACTIVE_TERM, assignedCourses = [] }) {
  const { state, request } = setup(t);
  Object.assign(state, { courses, records, major, activeTerm });
  state.student.currentSemester = semester;
  if (assignedCourses.length) assignCourses(state, assignedCourses);
  const forward = await request();
  assert.equal(forward.status, 200);
  state.records = [...records].reverse();
  assert.deepEqual(await request(), forward, 'record order does not matter');
  return forward.body;
}

test('Req #61 isolated mandatory-course candidates', async (t) => {
  await t.test('actual API mount is authenticated without bootstrapping the server', async () => {
    const source = await readFile(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(source, /app\.use\('\/api\/students', authenticate, studentDataRoutes\)/);
  });

  // ---- Access and validation ----
  for (const [name, role, status] of [
    ['Advisor', 'advisor', 200], ['Coordinator', 'coordinator', 200],
    ['staff not in the advising system', 'staff', 403], ['Advising Student', 'advising_student', 403],
    ['normal Student', 'normal_student', 403], ['Administrator', 'administrator', 403],
  ]) {
    await t.test(`authorization: ${name}`, async (t) => {
      const { state, request } = setup(t);
      state.caller.role = role;
      const response = await request();
      assert.equal(response.status, status);
      if (status === 403) {
        assert.deepEqual(response.body, { error: 'You do not have permission to perform this action' });
        assert.equal(state.reads.target, 0);
      }
    });
  }
  for (const authorization of ['', 'Bearer invalid']) {
    await t.test(`authentication rejects ${authorization || 'a missing token'}`, async (t) => {
      const { state, request } = setup(t);
      assert.equal((await request({ authorization })).status, 401);
      assert.equal(state.reads.target, 0);
    });
  }
  await t.test('inactive caller is rejected', async (t) => {
    const { state, request } = setup(t);
    state.caller.isActive = false;
    assert.equal((await request()).status, 403);
    assert.equal(state.reads.target, 0);
  });
  for (const assignedAdvisor of [OTHER, null]) {
    await t.test(`an Advisor can view a student assigned to ${assignedAdvisor ? 'another Advisor' : 'no Advisor'}`, async (t) => {
      const { state, request } = setup(t);
      state.student.assignedAdvisor = assignedAdvisor;
      assert.equal((await request()).status, 200);
    });
  }
  await t.test('malformed target ID returns 400 before any read', async (t) => {
    const { state, request } = setup(t);
    assert.deepEqual(await request({ studentId: 'bad-id' }), { status: 400, body: { error: 'Invalid student ID' } });
    assert.equal(state.reads.target, 0);
  });
  await t.test('nonexistent target returns 404', async (t) => {
    const { state, request } = setup(t);
    state.student = null;
    assert.deepEqual(await request(), { status: 404, body: { error: 'Student not found' } });
    assert.equal(state.reads.major, 0);
  });
  for (const role of ['normal_student', 'advisor', 'coordinator', 'administrator']) {
    await t.test(`target role ${role} returns 400`, async (t) => {
      const { state, request } = setup(t);
      state.student.role = role;
      assert.deepEqual(await request(), { status: 400, body: { error: 'Target user is not an advising student' } });
      assert.equal(state.reads.major, 0);
    });
  }
  for (const major of [undefined, null, 'bad-id']) {
    await t.test(`missing or invalid major ${String(major)} returns 409`, async (t) => {
      const { state, request } = setup(t);
      state.student.major = major;
      assert.deepEqual(await request(), { status: 409, body: { error: 'Student major reference is missing or invalid' } });
      assert.equal(state.reads.major, 0);
    });
  }
  await t.test('a major that no longer exists returns 409', async (t) => {
    const { state, request } = setup(t);
    state.major = null;
    assert.deepEqual(await request(), { status: 409, body: { error: 'Student major does not reference an existing major' } });
    assert.equal(state.reads.courses, 0);
  });
  for (const semester of [undefined, null, 0, -1, 1.5, '7']) {
    await t.test(`invalid current semester ${String(semester)} returns 409`, async (t) => {
      const { state, request } = setup(t);
      state.student.currentSemester = semester;
      assert.deepEqual(await request(), { status: 409, body: { error: 'Student current semester is missing or invalid' } });
      assert.equal(state.reads.courses, 0);
    });
  }

  // ---- Latest results and the two-semester cutoff ----
  const theory = course(50, 5);
  for (const [grade, expected] of [['F', 'F'], ['FF', 'FF'], ['FA', 'FA'], ['FX', 'FX'], ['FC', 'FC'], ['ABS', 'ABS'], [' f ', 'F'], ['ff', 'FF']]) {
    await t.test(`latest failure ${JSON.stringify(grade)} is shown once`, async (t) => {
      assert.deepEqual(await mandatory(t, { courses: [theory], records: [rec(theory, 'completed', grade)] }),
        listsOf({ failedCourses: [failed(theory, expected)] }));
    });
  }
  for (const grade of [...PASSING, ' d ', 'b+']) {
    await t.test(`latest ${JSON.stringify(grade)} is a pass`, async (t) => {
      assert.deepEqual(await mandatory(t, { courses: [theory], records: [rec(theory, 'completed', grade)] }), NONE);
    });
  }
  for (const grade of ['U', 'W', 'I', 'D-', 'XYZ', '', undefined, null]) {
    await t.test(`an attempted course with invalid grade ${JSON.stringify(grade)} returns 409`, async (t) => {
      const { state, request } = setup(t);
      state.courses = [theory]; state.records = [rec(theory, 'completed', grade)];
      const result = await request();
      assert.equal(result.status, 409);
      assert.match(result.body.error, /attempted course without a recognized final grade/);
    });
  }
  for (const semester of [1, 4, 5, 6, 7, 8, 9]) {
    const doc = course(100 + semester, semester);
    for (const [name, records, expected] of [
      ['never taken', [], listsOf({ unattendedCourses: [unattended(doc)] })],
      ['an empty unattended placeholder', [rec(doc, 'unattended')], listsOf({ unattendedCourses: [unattended(doc)] })],
      ['an F', [rec(doc, 'completed', 'F')], listsOf({ failedCourses: [failed(doc, 'F')] })],
    ]) await t.test(`semester ${semester}, ${name}, requires a two-semester gap`, async (t) => {
      assert.deepEqual(await mandatory(t, { courses: [doc], records }), semester <= 5 ? expected : NONE);
    });
  }
  const acl = course(704, 7);
  for (const semester of [7, 8, 9]) await t.test(`ACL semester 7 for a semester ${semester} student`, async (t) => {
    assert.deepEqual(await mandatory(t, { semester, courses: [acl] }), semester === 9 ? listsOf({ unattendedCourses: [unattended(acl)] }) : NONE);
  });
  for (const [previous, latest, expected] of [['F', 'FF', listsOf({ failedCourses: [failed(theory, 'FF')] })],
    ['F', 'D', NONE], ['D', 'F', listsOf({ failedCourses: [failed(theory, 'F')] })]]) {
    await t.test(`${previous} then ${latest} uses the latest result`, async (t) => {
      assert.deepEqual(await mandatory(t, { courses: [theory], records: [rec(theory, 'completed', previous), rec(theory, 'completed', latest, { term: WINTER_2025 })] }), expected);
    });
  }
  await t.test('an older grade correction does not move the attempt to the latest period', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [theory], records: [
      rec(theory, 'completed', 'D', { updatedAt: new Date('2026-10-09Z'), gradeCorrections: [{ oldGrade: 'F', newGrade: 'D', correctedAt: new Date('2026-10-09Z') }] }),
      rec(theory, 'completed', 'FF', { term: WINTER_2025 }),
    ] }), listsOf({ failedCourses: [failed(theory, 'FF')] }));
  });
  for (const [grade, expected] of [['B', NONE], ['FF', listsOf({ failedCourses: [failed(theory, 'FF')] })]]) {
    await t.test(`makeup ${grade} is ordered by its actual assessment term`, async (t) => {
      assert.deepEqual(await mandatory(t, { courses: [theory], records: [
        rec(theory, 'completed', grade, { assessmentHistory: [
          { attemptNumber: 0, term: WINTER_2024, grade: 'F' }, { attemptNumber: 2, term: MAKEUP_2025, grade },
        ] }), rec(theory, 'completed', 'D', { term: SUMMER_2025 }),
      ] }), expected);
    });
  }
  await t.test('a later full repetition supersedes a passing earlier makeup', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [theory], records: [
      rec(theory, 'completed', 'B', { assessmentHistory: [{ attemptNumber: 2, term: MAKEUP_2025, grade: 'B' }] }),
      rec(theory, 'completed', 'F', { term: WINTER_2025 }),
    ] }), listsOf({ failedCourses: [failed(theory, 'F')] }));
  });
  for (const grade of ['FC', 'FA', 'ABS']) await t.test(`recorded attendance failure ${grade} is failed, never unattended`, async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [theory], records: [rec(theory, 'unattended', grade)] }),
      listsOf({ failedCourses: [failed(theory, grade)] }));
  });
  await t.test('empty unattended placeholders do not replace an actual failed attempt', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [theory], records: [rec(theory, 'completed', 'F'),
      rec(theory, 'unattended', undefined, { term: WINTER_2025 })] }), listsOf({ failedCourses: [failed(theory, 'F')] }));
  });
  await t.test('a pending current repetition preserves the latest failure without a schedule', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [theory], records: [rec(theory, 'completed', 'F'), rec(theory, 'in-progress')] }),
      listsOf({ failedCourses: [failed(theory, 'F')] }));
  });
  await t.test('a pending registration alone does not establish a first attempt', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [theory], records: [rec(theory, 'in-progress')] }),
      listsOf({ unattendedCourses: [unattended(theory)] }));
  });
  await t.test('assigned current courses are excluded, without hiding other failures', async (t) => {
    const other = course(305, 4); const tutorial = course(306, 5);
    assert.deepEqual(await mandatory(t, { courses: [theory, other, tutorial], assignedCourses: [theory, tutorial],
      records: [rec(theory, 'completed', 'F'), rec(theory, 'in-progress'), rec(tutorial, 'completed', 'FF'),
        rec(other, 'completed', 'FC'), rec(other, 'in-progress')] }),
    listsOf({ failedCourses: [failed(other, 'FC')] }));
  });
  for (const role of ['advisor', 'coordinator']) await t.test(`Shahd's seeded pending repetitions remain failed for ${role}`, async (t) => {
    const { state, request } = setup(t);
    state.caller.role = role; state.student.currentSemester = 15;
    const as = course(102, 1, { code: 'AS102' }); const chem = course(103, 1, { code: 'CHEMT102' });
    const de = course(202, 2, { code: 'DE202' }); const practical = course(104, 1, { code: 'CHEMP102' });
    state.courses = [as, chem, de, practical];
    state.records = [rec(as, 'completed', 'FC'), rec(chem, 'completed', 'FF', { assessmentHistory: [
      { attemptNumber: 0, term: WINTER_2024, grade: 'F' }, { attemptNumber: 2, term: MAKEUP_2025, grade: 'FF' },
    ] }), rec(de, 'completed', 'FF'), rec(practical, 'completed', 'ABS'),
    rec(practical, 'completed', 'C+', { term: WINTER_2025 }),
    ...[as, chem, de].map((entry) => rec(entry, 'in-progress'))];
    const expected = { status: 200, body: listsOf({ failedCourses: [failed(as, 'FC'), failed(chem, 'FF'), failed(de, 'FF')] }) };
    assert.deepEqual(await request(), expected);
    state.records.reverse();
    assert.deepEqual(await request(), expected);
  });
  await t.test('a historical in-progress attempt does not suppress a later completed failure', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [theory], records: [rec(theory, 'in-progress', undefined, { term: WINTER_2024 }),
      rec(theory, 'completed', 'FF', { term: WINTER_2025 })] }), listsOf({ failedCourses: [failed(theory, 'FF')] }));
  });
  for (const [name, record] of [
    ['an unresolved historical enrollment', rec(theory, 'in-progress', undefined, { term: WINTER_2025 })],
    ['an unscheduled current enrollment with coursework but no final result', rec(theory, 'in-progress', undefined, { courseworkGrade: 'D' })],
    ['an unscheduled current enrollment with an ungraded assessment', rec(theory, 'in-progress', undefined, { assessmentHistory: [{ attemptNumber: 0, term: ACTIVE_TERM }] })],
    ['an unattended record with coursework', rec(theory, 'unattended', undefined, { courseworkGrade: 'D' })],
    ['an unattended record with an invalid non-text grade', rec(theory, 'unattended', 24)],
    ['a missing enrollment term', rec(theory, 'completed', 'F', { term: null })],
    ['a missing makeup term', rec(theory, 'completed', 'F', { assessmentHistory: [{ attemptNumber: 1, term: null, grade: 'F' }] })],
    ['an invalid assessment attempt number', rec(theory, 'completed', 'F', { assessmentHistory: [{ attemptNumber: 3, term: MAKEUP_2025, grade: 'F' }] })],
  ]) await t.test(`${name} returns a data-validation error`, async (t) => {
    const { state, request } = setup(t); state.courses = [theory]; state.records = [record];
    assert.equal((await request()).status, 409);
  });
  await t.test('an active makeup period is not a regular current enrollment term', async (t) => {
    const { state, request } = setup(t); state.courses = [theory]; state.records = [rec(theory, 'in-progress')];
    state.activeTerm = { ...MAKEUP_2025, isActive: true, makeupAttemptNumber: 2 };
    assert.equal((await request()).status, 409);
  });
  await t.test('no active term does not hide historical registrations', async (t) => {
    assert.deepEqual(await mandatory(t, { activeTerm: null, courses: [theory], records: [rec(theory, 'completed', 'F')] }),
      listsOf({ failedCourses: [failed(theory, 'F')] }));
  });
  await t.test('both parities appear in the overdue backlog with unchanged response rows', async (t) => {
    const even = course(60, 4); const never = course(61, 5);
    const result = await mandatory(t, { courses: [theory, even, never], records: [rec(theory, 'completed', 'FF')] });
    assert.deepEqual(result, { failedCourses: [failed(theory, 'FF')], unattendedCourses: [unattended(even), unattended(never)] });
    assert.deepEqual(Object.keys(result.failedCourses[0]), ['id', 'code', 'name', 'grade']);
    assert.deepEqual(Object.keys(result.unattendedCourses[0]), ['id', 'code', 'name']);
  });
  await t.test('only the matching major recommendation is used; archived courses are excluded', async (t) => {
    const otherOnly = course(62, 1, { recommendedSemesters: [{ major: OTHER, semester: 1 }] });
    const own = course(63, 5, { majors: [MAJOR, OTHER], recommendedSemesters: [{ major: OTHER, semester: 9 }, { major: MAJOR, semester: 5 }] });
    const archived = course(64, 5, { isArchived: true }); const other = course(65, 1, { majors: [OTHER] });
    assert.deepEqual(await mandatory(t, { courses: [otherOnly, own, archived, other], records: [rec(archived, 'completed', 'F')] }),
      listsOf({ unattendedCourses: [unattended(own)] }));
  });

  // ---- Elective quotas remain optional unless an attempted elective is needed ----
  const REQ = [{ semester: 9, count: 2 }, { semester: 10, count: 3 }];
  const configured = (requirements) => ({ requiredElectivesBySemester: requirements });
  const B = elective(901, 9); const C = elective(902, 10);
  const POOL = [911, 912, 913, 914, 915].map((n) => elective(n, 9));
  const needs = (doc, x, grade = 'F') => failed(doc, grade, `${doc.name} (Elective, needs to pass ${x} elective(s))`);
  const notSet = (doc) => failed(doc, 'F', `${doc.name} (Elective, elective requirement not set)`);
  async function electives(t, options) {
    const { semester = 11, passed = 0, failing = [B], courses = [], records = [] } = options;
    return mandatory(t, { semester, major: 'major' in options ? options.major : configured(REQ), courses: [...POOL, ...failing, ...courses],
      records: [...POOL.slice(0, passed).map((doc) => rec(doc, 'completed', 'A')), ...failing.map((doc) => rec(doc, 'completed', 'F')), ...records] });
  }
  for (const [name, options, expected] of [
    ['semester 10 is too early for semester 9', { semester: 10 }, NONE],
    ['semester 11, zero passes', {}, listsOf({ failedCourses: [needs(B, 2)] })],
    ['semester 11, one pass', { passed: 1 }, listsOf({ failedCourses: [needs(B, 1)] })],
    ['semester 11, quota met', { passed: 2 }, NONE],
    ['semester 12, both prior quotas apply', { semester: 12, passed: 1, failing: [B, C] }, listsOf({ failedCourses: [needs(B, 4), needs(C, 4)] })],
    ['semester 13 adds no invented curriculum quotas', { semester: 13, passed: 2 }, listsOf({ failedCourses: [needs(B, 3)] })],
    ['empty quota', { major: configured([]) }, NONE],
    ['explicit zero quota', { major: configured([{ semester: 9, count: 0 }]) }, NONE],
    ['quota not configured', { major: {} }, listsOf({ failedCourses: [notSet(B)] })],
    ['invalid quota remains unconfigured', { major: configured([{ semester: 9, count: -1 }]) }, listsOf({ failedCourses: [notSet(B)] })],
    ['an archived pass counts', { courses: [elective(930, 9, { isArchived: true })], records: [rec(elective(930, 9), 'completed', 'A')] }, listsOf({ failedCourses: [needs(B, 1)] })],
    ['an advanced elective pass counts', { courses: [elective(931, 12)], records: [rec(elective(931, 12), 'completed', 'A')] }, listsOf({ failedCourses: [needs(B, 1)] })],
    ['another major does not provide elective credit', { courses: [elective(932, 9, { majors: [OTHER] })], records: [rec(elective(932, 9), 'completed', 'A')] }, listsOf({ failedCourses: [needs(B, 2)] })],
    ['failed elective now passed', { records: [rec(B, 'completed', 'D', { term: WINTER_2025 })] }, NONE],
    ['failed elective pending registration', { records: [rec(B, 'in-progress')] }, listsOf({ failedCourses: [needs(B, 2)] })],
    ['unattended placeholder does not erase an elective failure', { records: [rec(B, 'unattended', undefined, { term: WINTER_2025 })] }, listsOf({ failedCourses: [needs(B, 2)] })],
    ['latest elective failure grade only', { records: [rec(B, 'completed', 'FF', { term: WINTER_2025 })] }, listsOf({ failedCourses: [needs(B, 2, 'FF')] })],
    ['archived failed elective', { failing: [elective(940, 9, { isArchived: true })] }, NONE],
    ['one elective passed twice counts once', { records: [rec(POOL[0], 'completed', 'A'), rec(POOL[0], 'completed', 'D', { term: WINTER_2025 })] }, listsOf({ failedCourses: [needs(B, 1)] })],
  ]) await t.test(`elective: ${name}`, async (t) => {
    assert.deepEqual(await electives(t, options), expected);
  });
  await t.test('an elective whose latest result is a failure no longer counts as passed', async (t) => {
    const { state, request } = setup(t); state.student.currentSemester = 11; state.major = configured(REQ); state.courses = [B, POOL[0]];
    state.records = [rec(POOL[0], 'completed', 'D'), rec(POOL[0], 'completed', 'FF', { term: WINTER_2025 }), rec(B, 'completed', 'F')];
    assert.deepEqual((await request()).body, listsOf({ failedCourses: [needs(B, 2), needs(POOL[0], 2, 'FF')] }));
  });
  for (const major of [configured(REQ), {}]) await t.test('unchosen electives and empty placeholders remain optional', async (t) => {
    assert.deepEqual(await electives(t, { major, failing: [], courses: [B, C], records: [rec(B, 'unattended')] }), NONE);
  });
  await t.test('a current elective repetition does not erase earlier earned quota credit', async (t) => {
    assert.deepEqual(await electives(t, { passed: 1, records: [rec(POOL[0], 'in-progress')] }), listsOf({ failedCourses: [needs(B, 1)] }));
  });
  await t.test('core and humanities candidates do not depend on elective configuration', async (t) => {
    const huma = course(80, 3, { courseType: 'HUMA' });
    assert.deepEqual(await mandatory(t, { major: configured([]), courses: [theory, huma], records: [rec(theory, 'completed', 'F')] }),
      { failedCourses: [failed(theory, 'F')], unattendedCourses: [unattended(huma)] });
  });
  await t.test('elective labels change only response names', async (t) => {
    const result = await electives(t, {});
    assert.equal(B.name, 'Course 901');
    assert.equal(result.failedCourses[0].name, 'Course 901 (Elective, needs to pass 2 elective(s))');
  });
});

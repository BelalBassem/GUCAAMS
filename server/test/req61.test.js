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

// Run with: node --import ./test/noDatabase.js --test test/req61.test.js
const CALLER = '111111111111111111111111';
const STUDENT = '222222222222222222222222';
const MAJOR = '333333333333333333333333';
const OTHER = '444444444444444444444444';
const SECRET = 'req61-isolated-test-secret';
const PASSING = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-'];
const NONE = { failedCourses: [], unattendedCourses: [] };
const id = (n) => String(n).padStart(24, 'c');
const course = (n, semester, extra = {}) => ({
  _id: id(n), code: `CSEN ${n}`, name: `Course ${n}`, courseType: 'CORE', isArchived: false,
  majors: [MAJOR], recommendedSemesters: [{ major: MAJOR, semester }], ...extra,
});
const elective = (n, semester, extra = {}) => course(n, semester, { courseType: 'ELECTIVE', ...extra });
const rec = (courseDoc, status, grade) => ({ course: courseDoc._id, status, grade });
const failed = (courseDoc, grade, name = courseDoc.name) => ({ id: courseDoc._id, code: courseDoc.code, name, grade });
const unattended = (courseDoc) => ({ id: courseDoc._id, code: courseDoc.code, name: courseDoc.name });
const listsOf = ({ failedCourses = [], unattendedCourses = [] }) => ({ failedCourses, unattendedCourses });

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
  for (const model of [User, Major, Course, AcademicRecord]) {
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
  t.mock.method(AcademicRecord, 'find', (filter) => ({ select: async (fields) => {
    assert.equal(fields, 'course status grade');
    const ids = majorCourses().map((entry) => entry._id);
    assert.deepEqual(filter, { student: STUDENT, course: { $in: ids } });
    state.reads.records += 1;
    return state.records.filter((entry) => ids.includes(entry.course));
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

// One scenario; also checks that reversing the records changes nothing (unless the
// expected grade label lists several grades, whose order follows the records).
async function mandatory(t, { semester = 7, courses, records = [], major = {}, orderMatters = false }) {
  const { state, request } = setup(t);
  Object.assign(state, { courses, records, major });
  state.student.currentSemester = semester;
  const forward = await request();
  assert.equal(forward.status, 200);
  if (!orderMatters) {
    state.records = [...records].reverse();
    assert.deepEqual(await request(), forward, 'record order does not matter');
  }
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

  // ---- Core courses (student in semester 7) ----
  const P = course(50, 5);
  for (const [grade, label] of [['F', 'F'], ['FF', 'FF'], ['U', 'U'], ['W', 'W'], ['I', 'I'], [' f ', 'F'],
    ['ff', 'FF'], ['XYZ', 'XYZ'], ['', 'No grade'], [undefined, 'No grade'], [null, 'No grade']]) {
    await t.test(`completed grade ${JSON.stringify(grade)} is failed, shown as "${label}"`, async (t) => {
      assert.deepEqual(await mandatory(t, { courses: [P], records: [rec(P, 'completed', grade)] }),
        { failedCourses: [failed(P, label)], unattendedCourses: [] });
    });
  }
  for (const grade of [...PASSING, ' d- ', 'b+']) {
    await t.test(`completed grade ${JSON.stringify(grade)} is a pass`, async (t) => {
      assert.deepEqual(await mandatory(t, { courses: [P], records: [rec(P, 'completed', grade)] }), NONE);
    });
  }
  for (const [semester, past] of [[1, true], [5, true], [6, true], [7, false], [8, false], [9, false]]) {
    const C = course(100 + semester, semester);
    for (const [kind, records, expected] of [
      ['never taken', [], listsOf({ unattendedCourses: [unattended(C)] })],
      ['an unattended record', [rec(C, 'unattended')], listsOf({ unattendedCourses: [unattended(C)] })],
      ['an F', [rec(C, 'completed', 'F')], listsOf({ failedCourses: [failed(C, 'F')] })],
    ]) {
      await t.test(`semester ${semester} course with ${kind} is ${past ? 'mandatory' : 'not mandatory'} in semester 7`, async (t) => {
        assert.deepEqual(await mandatory(t, { courses: [C], records }), past ? expected : NONE);
      });
    }
  }
  const ACL = course(704, 7);
  await t.test('a semester 7 course is not mandatory for a semester 7 student', async (t) => {
    assert.deepEqual(await mandatory(t, { semester: 7, courses: [ACL] }), NONE);
  });
  await t.test('the same course becomes mandatory once the student reaches semester 9', async (t) => {
    assert.deepEqual(await mandatory(t, { semester: 9, courses: [ACL] }), listsOf({ unattendedCourses: [unattended(ACL)] }));
  });
  for (const [name, attempts] of [
    ['F then B', [['completed', 'F'], ['completed', 'B']]],
    ['U then D-', [['completed', 'U'], ['completed', 'D-']]],
    ['unattended then C', [['unattended'], ['completed', 'C']]],
    ['F, unattended, then A', [['completed', 'F'], ['unattended'], ['completed', 'A']]],
    ['only in progress', [['in-progress']]],
    ['F then in progress', [['completed', 'F'], ['in-progress']]],
    ['unattended then in progress', [['unattended'], ['in-progress']]],
    ['an A on an in-progress record', [['in-progress', 'A']]],
  ]) {
    await t.test(`${name}: not mandatory`, async (t) => {
      assert.deepEqual(await mandatory(t, { courses: [P], records: attempts.map(([status, grade]) => rec(P, status, grade)) }), NONE);
    });
  }
  await t.test('an A on an unattended record is not a pass', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [P], records: [rec(P, 'unattended', 'A')] }),
      listsOf({ unattendedCourses: [unattended(P)] }));
  });
  await t.test('a failing record beats an unattended record, in either order', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [P], records: [rec(P, 'unattended'), rec(P, 'completed', 'F')] }),
      listsOf({ failedCourses: [failed(P, 'F')] }));
  });
  await t.test('several failing attempts give one entry with each distinct grade once', async (t) => {
    const body = await mandatory(t, { courses: [P], orderMatters: true,
      records: [rec(P, 'completed', 'F'), rec(P, 'completed', 'FF'), rec(P, 'completed', ' f '), rec(P, 'completed', '')] });
    assert.deepEqual(body, listsOf({ failedCourses: [failed(P, 'F, FF, No grade')] }));
  });
  await t.test('several unattended records give one entry', async (t) => {
    assert.deepEqual(await mandatory(t, { courses: [P], records: [rec(P, 'unattended'), rec(P, 'unattended')] }),
      listsOf({ unattendedCourses: [unattended(P)] }));
  });
  await t.test('only the student\'s own major semester counts', async (t) => {
    const otherOnly = course(60, 1, { majors: [MAJOR, OTHER], recommendedSemesters: [{ major: OTHER, semester: 1 }] });
    const ownFive = course(61, 5, { majors: [MAJOR, OTHER], recommendedSemesters: [{ major: OTHER, semester: 9 }, { major: MAJOR, semester: 5 }] });
    const otherMajor = course(62, 1, { majors: [OTHER], recommendedSemesters: [{ major: OTHER, semester: 1 }] });
    assert.deepEqual(await mandatory(t, { courses: [otherOnly, ownFive, otherMajor], records: [rec(otherOnly, 'completed', 'F')] }),
      listsOf({ unattendedCourses: [unattended(ownFive)] }));
  });
  await t.test('archived courses are never mandatory', async (t) => {
    const failedArchived = course(63, 5, { isArchived: true });
    const neverArchived = course(64, 5, { isArchived: true });
    assert.deepEqual(await mandatory(t, { courses: [failedArchived, neverArchived], records: [rec(failedArchived, 'completed', 'F')] }), NONE);
  });
  await t.test('a mixed history gives exact lists with no duplicates and no 409', async (t) => {
    const unknownGrade = course(70, 3);
    const absent = course(71, 4);
    const neverTaken = course(72, 2);
    const passed = course(73, 5);
    const future = course(74, 8);
    const body = await mandatory(t, { courses: [unknownGrade, absent, neverTaken, passed, future], records: [
      rec(unknownGrade, 'completed', '??'), rec(unknownGrade, 'completed', '??'), rec(absent, 'unattended'),
      rec(passed, 'completed', 'F'), rec(passed, 'completed', 'A'), rec(future, 'completed', 'F'),
    ] });
    assert.deepEqual(body, {
      failedCourses: [failed(unknownGrade, '??')],
      unattendedCourses: [unattended(absent), unattended(neverTaken)],
    });
    assert.deepEqual(Object.keys(body.failedCourses[0]), ['id', 'code', 'name', 'grade']);
    assert.deepEqual(Object.keys(body.unattendedCourses[0]), ['id', 'code', 'name']);
  });

  // ---- Electives ----
  const REQ = [{ semester: 9, count: 2 }, { semester: 10, count: 3 }];
  const configured = (requirements) => ({ requiredElectivesBySemester: requirements });
  const B = elective(901, 9);
  const C = elective(902, 10);
  const POOL = [911, 912, 913, 914, 915].map((n) => elective(n, 9));
  const passes = (count) => POOL.slice(0, count).map((entry) => rec(entry, 'completed', 'A'));
  const needs = (doc, x, grade = 'F') => failed(doc, grade, `${doc.name} (Elective, needs to pass ${x} elective(s))`);
  const notSet = (doc) => failed(doc, 'F', `${doc.name} (Elective, elective requirement not set)`);
  // Student with POOL electives (the first `passed` of them passed) and the `failing` electives failed once.
  function electives(t, options) {
    const { semester, passed = 0, failing = [B], courses = [], records = [], orderMatters } = options;
    const major = 'major' in options ? options.major : configured(REQ);
    return mandatory(t, { semester, major, orderMatters, courses: [...POOL, ...failing, ...courses],
      records: [...passes(passed), ...failing.map((doc) => rec(doc, 'completed', 'F')), ...records] });
  }

  for (const [name, options, expected] of [
    ['semester 9, failed elective from semester 8: nothing due yet', { semester: 9, failing: [elective(908, 8)] }, NONE],
    ['semester 9, failed elective from semester 9: current semester', { semester: 9 }, NONE],
    ['semester 10, 0 passed', { semester: 10 }, listsOf({ failedCourses: [needs(B, 2)] })],
    ['semester 10, 1 passed', { semester: 10, passed: 1 }, listsOf({ failedCourses: [needs(B, 1)] })],
    ['semester 10, 2 passed', { semester: 10, passed: 2 }, NONE],
    ['semester 10, 3 passed', { semester: 10, passed: 3 }, NONE],
    ['semester 11, 1 passed, two failed electives share X', { semester: 11, passed: 1, failing: [B, C] },
      listsOf({ failedCourses: [needs(B, 4), needs(C, 4)] })],
    ['semester 11, 5 passed', { semester: 11, passed: 5 }, NONE],
    ['semester 13, 2 passed: nothing past semester 10', { semester: 13, passed: 2 }, listsOf({ failedCourses: [needs(B, 3)] })],
    ['only semester 9 configured, student in semester 10', { semester: 10, major: configured([{ semester: 9, count: 2 }]) },
      listsOf({ failedCourses: [needs(B, 2)] })],
    ['only semester 9 configured, student in semester 11: semester 10 counts 0', { semester: 11, major: configured([{ semester: 9, count: 2 }]) },
      listsOf({ failedCourses: [needs(B, 2)] })],
    ['only semester 10 configured, 1 passed', { semester: 11, passed: 1, major: configured([{ semester: 10, count: 3 }]) },
      listsOf({ failedCourses: [needs(B, 2)] })],
    ['configured as []', { semester: 11, major: configured([]) }, NONE],
    ['configured with explicit zeros', { semester: 11, major: configured([{ semester: 9, count: 0 }, { semester: 10, count: 0 }]) }, NONE],
    ['field absent: requirement not set', { semester: 10, major: {} }, listsOf({ failedCourses: [notSet(B)] })],
    ['field undefined: requirement not set', { semester: 10, major: configured(undefined) }, listsOf({ failedCourses: [notSet(B)] })],
    ['negative stored count: requirement not set', { semester: 10, major: configured([{ semester: 9, count: -1 }]) },
      listsOf({ failedCourses: [notSet(B)] })],
    ['fractional stored count: requirement not set', { semester: 10, major: configured([{ semester: 9, count: 1.5 }]) },
      listsOf({ failedCourses: [notSet(B)] })],
    ['stored semester 12: requirement not set', { semester: 10, major: configured([{ semester: 12, count: 1 }]) },
      listsOf({ failedCourses: [notSet(B)] })],
    ['an elective passed twice after an F counts once', { semester: 10,
      records: [rec(POOL[0], 'completed', 'F'), rec(POOL[0], 'completed', 'A'), rec(POOL[0], 'completed', 'B')] },
      listsOf({ failedCourses: [needs(B, 1)] })],
    ['passes stored as " b+ " and "d-" count', { semester: 10,
      records: [rec(POOL[0], 'completed', ' b+ '), rec(POOL[1], 'completed', 'd-')] }, NONE],
    ['unattended, in-progress and failing elective records are not passes', { semester: 10,
      courses: [elective(920, 12)],
      records: [rec(POOL[0], 'unattended'), rec(POOL[1], 'in-progress'), rec(elective(920, 12), 'completed', 'W')] },
      listsOf({ failedCourses: [needs(B, 2)] })],
    ['an archived passed elective counts', { semester: 10, courses: [elective(930, 9, { isArchived: true })],
      records: [rec(elective(930, 9), 'completed', 'A')] }, listsOf({ failedCourses: [needs(B, 1)] })],
    ['a passed elective from a future semester counts', { semester: 10, courses: [elective(931, 12)],
      records: [rec(elective(931, 12), 'completed', 'A')] }, listsOf({ failedCourses: [needs(B, 1)] })],
    ['a passed elective of another major does not count', { semester: 10,
      courses: [elective(932, 9, { majors: [OTHER], recommendedSemesters: [{ major: OTHER, semester: 9 }] })],
      records: [rec(elective(932, 9), 'completed', 'A')] }, listsOf({ failedCourses: [needs(B, 2)] })],
    ['failed elective later passed with D-', { semester: 10, records: [rec(B, 'completed', 'D-')] }, NONE],
    ['failed elective now in progress', { semester: 10, records: [rec(B, 'in-progress')] }, NONE],
    ['failed elective with an unattended record stays failed', { semester: 10, records: [rec(B, 'unattended')] },
      listsOf({ failedCourses: [needs(B, 2)] })],
    ['archived failed elective', { semester: 10, failing: [elective(940, 9, { isArchived: true })] }, NONE],
    ['failed elective from the current semester', { semester: 10, failing: [elective(943, 10)] }, NONE],
  ]) {
    await t.test(`elective: ${name}`, async (t) => {
      assert.deepEqual(await electives(t, options), expected);
    });
  }
  for (const [name, major] of [['configured', configured(REQ)], ['not configured', {}]]) {
    await t.test(`elective: never-taken and unattended-only electives are never listed (${name})`, async (t) => {
      const never = elective(941, 9);
      const absent = elective(942, 9);
      assert.deepEqual(await electives(t, { semester: 10, major, failing: [], courses: [never, absent],
        records: [rec(absent, 'unattended')] }), NONE);
    });
  }
  await t.test('elective: a failed elective shows each distinct failing grade', async (t) => {
    const body = await electives(t, { semester: 10, orderMatters: true, records: [rec(B, 'completed', 'FF')] });
    assert.deepEqual(body, listsOf({ failedCourses: [needs(B, 2, 'F, FF')] }));
  });
  for (const [name, major] of [['not configured', {}], ['configured', configured(REQ)], ['configured as []', configured([])]]) {
    await t.test(`core and humanities results do not depend on elective configuration (${name})`, async (t) => {
      const failedCore = course(80, 5);
      const huma = course(81, 3, { courseType: 'HUMA' });
      assert.deepEqual(await mandatory(t, { semester: 11, major, courses: [failedCore, huma], records: [rec(failedCore, 'completed', 'F')] }),
        { failedCourses: [failed(failedCore, 'F')], unattendedCourses: [unattended(huma)] });
    });
  }
  await t.test('labels are added to the response only; stored names and core names are unchanged', async (t) => {
    const core = course(82, 5);
    const body = await electives(t, { semester: 10, courses: [core], records: [rec(core, 'completed', 'F')] });
    assert.equal(B.name, 'Course 901');
    assert.deepEqual(body.failedCourses.find((entry) => entry.id === core._id), failed(core, 'F'));
    assert.equal(body.failedCourses.find((entry) => entry.id === B._id).name, 'Course 901 (Elective, needs to pass 2 elective(s))');
  });
});

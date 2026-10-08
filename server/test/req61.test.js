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
import Preference from '../models/preferenceModel.js';
import Schedule from '../models/scheduleModel.js';

const CALLER = '111111111111111111111111';
const STUDENT = '222222222222222222222222';
const MAJOR = '333333333333333333333333';
const OTHER = '444444444444444444444444';
const COURSE = '555555555555555555555555';
const SECRET = 'req61-isolated-test-secret';
const PASSING = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-'];
const empty = { failedCourses: [], unattendedCourses: [] };
const row = { id: COURSE, code: 'CSEN 501', name: 'Test course' };
const record = (status, grade, course = COURSE) => ({ course, status, grade });
const failed = { failedCourses: [{ ...row, grade: 'F' }], unattendedCourses: [] };
const unattended = { failedCourses: [], unattendedCourses: [row] };

function setup(t) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const forbidden = () => { throw new Error('Database connections, unexpected queries and writes are forbidden'); };
  t.mock.method(mongoose, 'connect', forbidden);
  t.mock.method(mongoose, 'createConnection', forbidden);
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);
  const models = [User, Major, Course, AcademicRecord, AcademicTerm, Preference, Schedule];
  const writes = ['create', 'insertMany', 'insertOne', 'bulkWrite', 'bulkSave', 'updateOne', 'updateMany',
    'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'findByIdAndUpdate', 'deleteOne',
    'deleteMany', 'findOneAndDelete', 'findByIdAndDelete'];
  for (const model of models) {
    for (const method of writes) {
      if (typeof model[method] === 'function') t.mock.method(model, method, forbidden);
    }
    for (const method of ['insertOne', 'insertMany', 'bulkWrite', 'updateOne', 'updateMany',
      'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
      if (typeof model.collection[method] === 'function') t.mock.method(model.collection, method, forbidden);
    }
  }
  const state = {
    caller: { _id: CALLER, role: 'advisor', isActive: true, tokenVersion: 0,
      advisingMembership: { isMember: true } },
    student: { _id: STUDENT, role: 'advising_student', major: MAJOR, currentSemester: 7,
      assignedAdvisor: OTHER },
    majorExists: true,
    catalogue: [{ _id: COURSE, code: row.code, name: row.name, majors: [MAJOR],
      recommendedSemesters: [{ major: MAJOR, semester: 7 }] }],
    records: [],
    reads: { target: 0, major: 0, catalogue: 0, records: 0 },
  };
  t.mock.method(User, 'findById', (id) => ({ select: async (projection) => {
    if (projection === '+tokenVersion') {
      assert.equal(String(id), CALLER);
      return state.caller;
    }
    assert.equal(projection, 'role major currentSemester');
    assert.equal(String(id), STUDENT);
    state.reads.target++;
    return state.student;
  } }));
  t.mock.method(Major, 'exists', async (filter) => {
    assert.deepEqual(filter, { _id: state.student.major });
    state.reads.major++;
    return state.majorExists ? { _id: MAJOR } : null;
  });
  t.mock.method(Course, 'find', (filter) => ({ select: async (projection) => {
    assert.equal(projection, '_id code name');
    assert.deepEqual(filter, {
      majors: MAJOR,
      recommendedSemesters: { $elemMatch: { major: MAJOR, semester: { $lte: state.student.currentSemester } } },
    });
    state.reads.catalogue++;
    // Simulate only the asserted query; this does not verify MongoDB's query engine.
    return state.catalogue.filter((course) => course.majors.includes(MAJOR) &&
      course.recommendedSemesters.some((entry) => entry.major === MAJOR &&
        entry.semester <= state.student.currentSemester));
  } }));
  t.mock.method(AcademicRecord, 'find', (filter) => ({ select: async (projection) => {
    assert.equal(projection, 'course status grade');
    const eligible = state.catalogue.filter((course) => course.majors.includes(MAJOR) &&
      course.recommendedSemesters.some((entry) => entry.major === MAJOR &&
        entry.semester <= state.student.currentSemester)).map((course) => course._id);
    assert.deepEqual(filter, { student: STUDENT, course: { $in: eligible } });
    state.reads.records++;
    return state.records.filter((entry) => eligible.includes(entry.course));
  } }));
  const token = jwt.sign({ sub: CALLER, ver: 0 }, SECRET);
  function request({ studentId = STUDENT, authorization = `Bearer ${token}` } = {}) {
    return new Promise((resolve, reject) => {
      const req = { method: 'GET', url: `/${studentId}/mandatory-courses`,
        get: (name) => name.toLowerCase() === 'authorization' ? authorization : undefined };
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

test('Req #61 isolated mandatory-course candidates', async (t) => {
  await t.test('actual API mount is authenticated without bootstrapping the server', async () => {
    const source = await readFile(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(source, /app\.use\('\/api\/students', authenticate, studentDataRoutes\)/);
  });
  for (const [name, role, membership, status] of [
    ['member Advisor', 'advisor', { isMember: true }, 200],
    ['staff not in the advising system', 'staff', undefined, 403],
    ['Advisor (role advisor means currently in the advising system)', 'advisor', undefined, 200],
    ['Coordinator', 'coordinator', undefined, 200],
    ['Advising Student', 'advising_student', undefined, 403],
    ['normal Student', 'normal_student', undefined, 403],
    ['Administrator', 'administrator', undefined, 403],
  ]) {
    await t.test(`authorization: ${name}`, async (t) => {
      const { state, request } = setup(t);
      state.caller.role = role;
      state.caller.advisingMembership = membership;
      const response = await request();
      assert.equal(response.status, status);
      if (status === 403) {
        assert.equal(state.reads.target, 0);
        assert.deepEqual(response.body, { error: role === 'advisor'
          ? 'You are not a member of the advising system' : 'You do not have permission to perform this action' });
      }
    });
  }
  for (const authorization of ['', 'Bearer invalid']) {
    await t.test(`authentication rejects ${authorization || 'missing token'}`, async (t) => {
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
  await t.test('member Advisor can view another Advisor’s or unassigned student', async (t) => {
    const { state, request } = setup(t);
    for (const assignedAdvisor of [OTHER, null]) {
      state.student.assignedAdvisor = assignedAdvisor;
      assert.equal((await request()).status, 200);
    }
  });
  await t.test('malformed target ID returns 400 before target lookup', async (t) => {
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
    await t.test(`missing/invalid major ${String(major)} returns 409`, async (t) => {
      const { state, request } = setup(t);
      state.student.major = major;
      assert.equal((await request()).status, 409);
      assert.equal(state.reads.major, 0);
    });
  }
  await t.test('nonexistent major reference returns 409', async (t) => {
    const { state, request } = setup(t);
    state.majorExists = false;
    assert.equal((await request()).status, 409);
    assert.equal(state.reads.catalogue, 0);
  });
  for (const semester of [undefined, null, 0, -1, 1.5, '7']) {
    await t.test(`invalid semester ${String(semester)} returns 409`, async (t) => {
      const { state, request } = setup(t);
      state.student.currentSemester = semester;
      assert.equal((await request()).status, 409);
      assert.equal(state.reads.catalogue, 0);
    });
  }
  await t.test('catalogue uses the same major entry and includes only past/current semesters', async (t) => {
    const { state, request } = setup(t);
    const course = (id, majors, entries) => ({ _id: id, code: id, name: 'Scope fixture', majors, recommendedSemesters: entries });
    state.catalogue = [
      course('666666666666666666666666', [MAJOR], [{ major: MAJOR, semester: 6 }]),
      course(COURSE, [MAJOR], [{ major: MAJOR, semester: 7 }]),
      course('777777777777777777777777', [MAJOR], [{ major: MAJOR, semester: 8 }]),
      course('888888888888888888888888', [OTHER], [{ major: OTHER, semester: 1 }]),
      course('999999999999999999999999', [MAJOR, OTHER], [{ major: MAJOR, semester: 8 }, { major: OTHER, semester: 1 }]),
    ];
    state.records = [record('completed', 'UNKNOWN', '777777777777777777777777')];
    const response = await request();
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.unattendedCourses.map((entry) => entry.id), ['666666666666666666666666', COURSE]);
    assert.deepEqual(response.body.failedCourses, []);
  });
  for (const grade of PASSING) {
    await t.test(`completed ${grade} resolves historical evidence including malformed grades`, async (t) => {
      const { state, request } = setup(t);
      state.records = [record('completed', 'F'), record('completed', 'U'), record('unattended'),
        record('completed', 'UNKNOWN'), record('in-progress'), record('completed', grade)];
      assert.deepEqual(await request(), { status: 200, body: empty });
      state.records.reverse();
      assert.deepEqual(await request(), { status: 200, body: empty });
    });
  }
  for (const [name, records, expected] of [
    ['normalized passing grade', [record('completed', ' d- ')], empty],
    ['normalized failed grade', [record('completed', ' f ')], failed],
    ['normalized unattended grade', [record('completed', ' u ')], unattended],
    ['completed F', [record('completed', 'F')], failed],
    ['duplicate F attempts', [record('completed', 'F'), record('completed', 'F')], failed],
    ['completed U', [record('completed', 'U')], unattended],
    ['explicit unattended', [record('unattended')], unattended],
    ['duplicate unattended evidence', [record('unattended'), record('completed', 'U')], unattended],
    ['no academic record', [], unattended],
    ['mixed F and U', [record('completed', 'F'), record('completed', 'U')], failed],
    ['mixed F and unattended', [record('completed', 'F'), record('unattended')], failed],
    ['only in-progress', [record('in-progress')], empty],
    ['F plus current retake', [record('completed', 'F'), record('in-progress')], failed],
    ['U plus current retake', [record('completed', 'U'), record('in-progress')], unattended],
    ['unattended plus current retake', [record('unattended'), record('in-progress')], unattended],
    ['passing grade on in-progress does not resolve F', [record('completed', 'F'), record('in-progress', 'A+')], failed],
  ]) {
    await t.test(name, async (t) => {
      const { state, request } = setup(t);
      state.records = records;
      assert.deepEqual(await request(), { status: 200, body: expected });
      state.records = [...records].reverse();
      assert.deepEqual(await request(), { status: 200, body: expected });
    });
  }
  for (const grade of ['', '   ', undefined, 'UNKNOWN']) {
    for (const [name, other] of [['alone', []], ['with F', [record('completed', 'F')]],
      ['with U', [record('completed', 'U')]], ['with unattended', [record('unattended')]]]) {
      await t.test(`malformed completed grade ${String(grade)} ${name} returns identifying 409`, async (t) => {
        const { state, request } = setup(t);
        state.records = [record('completed', grade), ...other];
        const response = await request();
        assert.equal(response.status, 409);
        assert.deepEqual(Object.keys(response.body), ['error']);
        assert.ok(response.body.error.includes(row.code));
        assert.ok(response.body.error.includes(COURSE));
        assert.match(response.body.error, /missing or unrecognized grade/);
      });
    }
  }
  await t.test('empty catalogue returns exact empty contract', async (t) => {
    const { state, request } = setup(t);
    state.catalogue = [];
    assert.deepEqual(await request(), { status: 200, body: empty });
  });
  await t.test('combined result has exact fields, no credit hours and no duplicate courses', async (t) => {
    const { state, request } = setup(t);
    const second = '666666666666666666666666';
    state.catalogue.push({ ...state.catalogue[0], _id: second, code: 'CSEN 502', name: 'Second course' });
    state.records = [record('completed', 'F'), record('unattended'), record('completed', 'F')];
    const response = await request();
    assert.deepEqual(response, { status: 200, body: {
      failedCourses: [{ ...row, grade: 'F' }],
      unattendedCourses: [{ id: second, code: 'CSEN 502', name: 'Second course' }],
    } });
    const rows = [...response.body.failedCourses, ...response.body.unattendedCourses];
    assert.equal(new Set(rows.map((entry) => entry.id)).size, rows.length);
    for (const entry of rows) assert.equal(Object.hasOwn(entry, 'creditHours'), false);
  });
  await t.test('connection/query/write guards are active', async (t) => {
    setup(t);
    assert.throws(() => mongoose.connect('mongodb://forbidden'), /forbidden/);
    assert.throws(() => mongoose.createConnection('mongodb://forbidden'), /forbidden/);
    assert.throws(() => AcademicTerm.findOne().exec(), /forbidden/);
    for (const model of [User, AcademicRecord, Course, Preference, AcademicTerm]) {
      assert.throws(() => model.create({}), /forbidden/);
      assert.throws(() => model.updateOne({}, {}), /forbidden/);
      assert.throws(() => model.deleteMany({}), /forbidden/);
      assert.throws(() => model.collection.updateOne({}, {}), /forbidden/);
    }
  });
});

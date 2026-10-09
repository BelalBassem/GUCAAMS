import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { getTranscript } from '../controllers/academicRecordController.js';
import AcademicRecord from '../models/academicRecordModel.js';
import User from '../models/userModel.js';

// Run with: node --import ./test/noDatabase.js --test test/req55.test.js
const STUDENT_ID = '222222222222222222222222';
const OTHER_ID = '999999999999999999999999';
const SECOND_STUDENT_ID = '444444444444444444444444'; // another advising student
const NORMAL_STUDENT_ID = '555555555555555555555555';
const course = (code, lectureHours, tutorialHours, labHours) => ({ code, name: `${code} name`, lectureHours, tutorialHours, labHours });
const record = (id, courseDoc, term, grade) => ({ _id: id, course: courseDoc, term, grade });
const CSEN = course('CSEN 401', 0, 0, 4);
const MATH = course('MATH 203', 2, 2, 0);
const PHYS = course('PHYS 101', 2, 2, 0);
const CHEM = course('CHEM 102', 2, 0, 2);
const RECORDS = [
  // Academic year 2025/2026: Winter uses its own year; every other season uses the prior year.
  record('r1', CSEN, { name: 'Winter 2025' }, 'B+'),
  record('r2', MATH, { name: 'Spring 2026' }, 'C'),
  record('r3', PHYS, { name: 'Summer Round 1 2026' }, 'A'),
  record('r4', CHEM, { name: 'Summer Round 2 2026' }, 'B'),
  record('r5', MATH, { name: 'Spring Makeup 2026' }, 'D'),
  record('r6', PHYS, { name: 'Summer Makeup 2026' }, 'C'),
  record('r7', null, { name: 'Winter 2025' }, 'A'), // course no longer available
  // Other academic years.
  record('r8', course('ENGL 101', 2, 0, 0), { name: 'Winter 2024' }, 'A-'), // 2024/2025
  record('r9', course('CSEN 501', 2, 2, 0), { name: 'Winter 2026' }), // 2026/2027, in progress, no grade
  // Ignored: no valid term.
  record('r10', CSEN, { name: 'Fall 2025' }, 'A'),
  record('r11', CSEN, null, 'A'),
];
const EMPTY_RESULTS = { winter: [], spring: [], summerRound1: [], summerRound2: [], springMakeup: [], summerMakeup: [] };
const result = (id, courseDoc, grade) => ({
  id, code: courseDoc.code, name: courseDoc.name,
  creditHours: courseDoc.lectureHours + courseDoc.tutorialHours + courseDoc.labHours, grade,
});

function setup(t) {
  // Fail immediately on any real connection, query or write.
  const forbidden = () => { throw new Error('Database access is forbidden in Req #55 tests'); };
  t.mock.method(mongoose, 'connect', forbidden);
  t.mock.method(mongoose, 'createConnection', forbidden);
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);
  for (const model of [AcademicRecord, User]) {
    for (const method of ['create', 'insertMany', 'bulkWrite', 'updateOne', 'updateMany', 'replaceOne',
      'findOneAndUpdate', 'findByIdAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndDelete']) {
      if (typeof model[method] === 'function') t.mock.method(model, method, forbidden);
    }
  }
  t.mock.method(console, 'error', () => {}); // the controller logs before answering 500

  const state = { records: RECORDS, reads: 0, failRecords: false, student: { role: 'advising_student' }, userReads: 0 };
  t.mock.method(User, 'findById', (id) => ({ select: async (fields) => {
    assert.equal(fields, 'role');
    assert.equal(String(id), STUDENT_ID);
    state.userReads += 1;
    return state.student;
  } }));
  t.mock.method(AcademicRecord, 'find', (filter) => {
    if (state.failRecords) throw new Error('simulated database failure');
    assert.equal(String(filter.student), STUDENT_ID);
    state.reads += 1;
    return {
      populate: async (paths) => {
        assert.equal(paths, 'course term assessmentHistory.term');
        return state.records;
      },
    };
  });
  return state;
}

async function transcript({ studentId = STUDENT_ID, query = {}, user = { _id: STUDENT_ID, role: 'advising_student' } } = {}) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    // Match the JSON representation received by the frontend.
    json(body) { this.body = JSON.parse(JSON.stringify(body)); return this; },
  };
  await getTranscript({ params: { studentId }, query, user }, res);
  return { status: res.statusCode, body: res.body };
}

test('Req #55 isolated transcript', async (t) => {
  await t.test('production route keeps authentication and its API path', async () => {
    // Read only; do not import server.js because it bootstraps MongoDB.
    const routes = await readFile(new URL('../routes/academicRecordRoutes.js', import.meta.url), 'utf8');
    assert.match(routes, /router\.get\('\/transcript\/:studentId', requireAuth, getTranscript\)/);
    const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(server, /app\.use\('\/api\/academic-history', academicRecordRoutes\)/);
  });

  await t.test('an advising student can view their own transcript', async (t) => {
    setup(t);
    assert.equal((await transcript()).status, 200);
  });

  // Advising students: only the account in the token, checked before anything is read.
  for (const [name, requester, target] of [
    ['another advising student', SECOND_STUDENT_ID, STUDENT_ID],
    ['the reverse direction', STUDENT_ID, SECOND_STUDENT_ID],
    ['a normal student', STUDENT_ID, NORMAL_STUDENT_ID],
    ['a malformed ID', STUDENT_ID, 'not-an-id'],
  ]) {
    await t.test(`an advising student cannot view the transcript of ${name}`, async (t) => {
      const state = setup(t);
      const response = await transcript({ studentId: target, user: { _id: requester, role: 'advising_student' } });
      assert.deepEqual(response, { status: 403, body: { error: 'You can only view your own transcript' } });
      assert.equal(state.reads, 0);
      assert.equal(state.userReads, 0);
    });
  }

  for (const role of ['advisor', 'coordinator']) {
    await t.test(`${role} can view an advising student transcript`, async (t) => {
      setup(t);
      assert.equal((await transcript({ user: { _id: OTHER_ID, role } })).status, 200);
    });
  }

  for (const role of ['normal_student', 'administrator']) {
    await t.test(`${role} is forbidden`, async (t) => {
      const state = setup(t);
      const response = await transcript({ user: { _id: OTHER_ID, role } });
      assert.deepEqual(response, { status: 403, body: { error: 'You do not have permission to view transcripts' } });
      assert.equal(state.reads, 0);
    });
  }

  for (const role of ['advisor', 'coordinator']) {
    for (const studentId of ['not-an-id', '12345']) {
      await t.test(`${role}: malformed student ID "${studentId}" returns 400`, async (t) => {
        const state = setup(t);
        assert.deepEqual(await transcript({ studentId, user: { _id: OTHER_ID, role } }),
          { status: 400, body: { error: 'Invalid student ID' } });
        assert.equal(state.reads, 0);
        assert.equal(state.userReads, 0);
      });
    }
  }

  await t.test('nonexistent student returns 404', async (t) => {
    const state = setup(t);
    state.student = null;
    assert.deepEqual(await transcript({ user: { _id: OTHER_ID, role: 'advisor' } }),
      { status: 404, body: { error: 'Student not found' } });
    assert.equal(state.reads, 0);
  });

  for (const targetRole of ['normal_student', 'advisor', 'coordinator', 'administrator', 'staff']) {
    for (const role of ['advisor', 'coordinator']) {
      await t.test(`${role}: a ${targetRole} target returns 400`, async (t) => {
        const state = setup(t);
        state.student.role = targetRole;
        assert.deepEqual(await transcript({ user: { _id: OTHER_ID, role } }),
          { status: 400, body: { error: 'Target user is not an advising student' } });
        assert.equal(state.reads, 0);
      });
    }
  }

  await t.test('without a year, lists attended academic years newest first and no results', async (t) => {
    setup(t);
    assert.deepEqual(await transcript(), {
      status: 200,
      body: {
        studentId: STUDENT_ID,
        // Each year once; records with a missing or invalid term name are ignored.
        years: [
          { id: '2026/2027', label: '2026/2027' },
          { id: '2025/2026', label: '2025/2026' },
          { id: '2024/2025', label: '2024/2025' },
        ],
        selectedYearResults: EMPTY_RESULTS,
      },
    });
  });

  await t.test('a selected year groups its results by season, makeups included', async (t) => {
    setup(t);
    const response = await transcript({ query: { academicYear: '2025/2026' } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.selectedYearResults, {
      winter: [result('r1', CSEN, 'B+'), { id: 'r7', code: 'Unknown', name: 'Unknown', creditHours: 0, grade: 'A' }],
      spring: [result('r2', MATH, 'C')],
      summerRound1: [result('r3', PHYS, 'A')],
      summerRound2: [result('r4', CHEM, 'B')],
      springMakeup: [result('r5', MATH, 'D')],
      summerMakeup: [result('r6', PHYS, 'C')],
    });
    assert.equal(response.body.years.length, 3, 'the year list is still returned');
  });

  await t.test('Winter starts a new academic year; other years are left out', async (t) => {
    setup(t);
    // Winter 2024 belongs to 2024/2025, not 2023/2024 or 2025/2026.
    const earlier = await transcript({ query: { academicYear: '2024/2025' } });
    assert.deepEqual(earlier.body.selectedYearResults, {
      ...EMPTY_RESULTS, winter: [result('r8', RECORDS[7].course, 'A-')],
    });
    // Winter 2026 starts 2026/2027; an in-progress result has no grade yet.
    const later = await transcript({ query: { academicYear: '2026/2027' } });
    const { grade, ...inProgress } = result('r9', RECORDS[8].course, undefined);
    assert.equal(grade, undefined);
    assert.deepEqual(later.body.selectedYearResults, { ...EMPTY_RESULTS, winter: [inProgress] });
  });

  await t.test('a year the student did not attend returns no results', async (t) => {
    setup(t);
    const response = await transcript({ query: { academicYear: '2023/2024' } });
    assert.equal(response.status, 200);
    assert.deepEqual(response.body.selectedYearResults, EMPTY_RESULTS);
  });

  await t.test('a student with no records has no years and no results', async (t) => {
    const state = setup(t);
    state.records = [];
    assert.deepEqual((await transcript()).body, { studentId: STUDENT_ID, years: [], selectedYearResults: EMPTY_RESULTS });
  });

  await t.test('a database failure returns 500', async (t) => {
    const state = setup(t);
    state.failRecords = true;
    assert.deepEqual(await transcript(), { status: 500, body: { error: 'Internal server error' } });
  });

  await t.test('connection, query and write guards are active', async (t) => {
    setup(t);
    assert.throws(() => mongoose.connect('mongodb://forbidden'), /forbidden/);
    assert.throws(() => mongoose.createConnection('mongodb://forbidden'), /forbidden/);
    assert.throws(() => User.findOne().exec(), /forbidden/);
    for (const model of [AcademicRecord, User]) {
      assert.throws(() => model.create({}), /forbidden/);
      assert.throws(() => model.updateOne({}, {}), /forbidden/);
      assert.throws(() => model.deleteMany({}), /forbidden/);
    }
  });

});

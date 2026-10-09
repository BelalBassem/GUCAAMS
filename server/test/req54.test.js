import Major from '../models/majorModel.js';
import AcademicTerm from '../models/termModel.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { getAcademicHistory } from '../controllers/academicRecordController.js';
import AcademicRecord from '../models/academicRecordModel.js';
import Course from '../models/courseModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import User from '../models/userModel.js';

// Run with: node --import ./test/noDatabase.js --test test/req54.test.js
const STUDENT_ID = '222222222222222222222222';
const OTHER_ID = '999999999999999999999999';
const SECOND_STUDENT_ID = '444444444444444444444444'; // another advising student
const NORMAL_STUDENT_ID = '555555555555555555555555';
const MAJOR_ID = '333333333333333333333333';
const id = (n) => String(n).padStart(24, 'a');
const course = (n, code, lectureHours, tutorialHours, labHours, prerequisites = []) => ({
  _id: id(n), code, name: `${code} name`, lectureHours, tutorialHours, labHours, prerequisites,
  majors: [MAJOR_ID], recommendedSemesters: [{ major: MAJOR_ID, semester: 1 }],
});

// Catalogue of the student's major, one course per history case.
const PASSED = course(1, 'CSEN 101', 2, 2, 0); // 4 hours, passed
const FAILED = course(2, 'CSEN 102', 2, 0, 2); // 4 hours, F only
const GRADE_U = course(3, 'CSEN 103', 1, 1, 0); // 2 hours, U only
const UNATTENDED = course(4, 'CSEN 104', 2, 0, 0); // 2 hours, unattended status only
const RETAKEN = course(5, 'CSEN 105', 3, 0, 0); // 3 hours, F then B
const CURRENT = course(6, 'CSEN 106', 2, 2, 0); // in progress
const UNTAKEN = course(7, 'CSEN 107', 2, 2, 0, [{ _id: id(1), code: 'CSEN 101' }]); // no record, offered in two seasons
const CATALOGUE = [PASSED, FAILED, GRADE_U, UNATTENDED, RETAKEN, CURRENT, UNTAKEN];
const record = (courseDoc, term, status, grade) => ({ course: courseDoc, term: { name: term }, status, grade });
const RECORDS = [
  record(PASSED, 'Winter 2024', 'completed', 'A'),
  record(FAILED, 'Winter 2024', 'completed', 'F'),
  record(GRADE_U, 'Spring 2025', 'completed', 'U'),
  record(UNATTENDED, 'Spring 2025', 'unattended'),
  record(RETAKEN, 'Winter 2024', 'completed', 'F'),
  record(RETAKEN, 'Winter 2025', 'completed', 'B'),
  record(CURRENT, 'Winter 2025', 'in-progress'),
];
const OFFERINGS = [
  { course: UNTAKEN._id, term: { name: 'Winter 2025' } },
  { course: UNTAKEN._id, term: { name: 'Spring 2026' } },
  { course: UNTAKEN._id, term: { name: 'Winter 2026' } }, // same season again
  { course: FAILED._id, term: { name: 'Fall 2025' } }, // not a valid term name; ignored
];

function setup(t) {
  t.mock.method(Major, 'findById', () => ({ lean: async () => state.major ?? { _id: MAJOR_ID } }));
  t.mock.method(AcademicTerm, 'find', () => ({ lean: async () => [] }));
  // Fail immediately on any real connection, query or write.
  const forbidden = () => { throw new Error('Database access is forbidden in Req #54 tests'); };
  t.mock.method(mongoose, 'connect', forbidden);
  t.mock.method(mongoose, 'createConnection', forbidden);
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);
  for (const model of [AcademicRecord, Course, CourseOffering, User]) {
    for (const method of ['create', 'insertMany', 'bulkWrite', 'updateOne', 'updateMany', 'replaceOne',
      'findOneAndUpdate', 'findByIdAndUpdate', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndDelete']) {
      if (typeof model[method] === 'function') t.mock.method(model, method, forbidden);
    }
  }
  t.mock.method(console, 'error', () => {}); // the controller logs before answering 500

  const state = {
    student: {
      _id: STUDENT_ID,
      role: 'advising_student',
      fullName: 'Test Student',
      studentId: '61-1234',
      major: MAJOR_ID,
      currentSemester: 5,
      assignedAdvisor: OTHER_ID,
      async populate(path, fields) {
        assert.equal(path, 'assignedAdvisor');
        assert.equal(fields, 'fullName email');
        this.assignedAdvisor = state.advisor;
      },
    },
    advisor: { fullName: 'Advisor One', email: 'advisor.one@guc.edu.eg' },
    records: RECORDS,
    catalogue: CATALOGUE,
    offerings: OFFERINGS,
    reads: 0,
    failRecords: false,
  };
  t.mock.method(User, 'findById', async (userId) => {
    assert.equal(String(userId), STUDENT_ID);
    state.reads += 1;
    return state.student;
  });
  t.mock.method(AcademicRecord, 'find', (filter) => {
    if (state.failRecords) throw new Error('simulated database failure');
    assert.deepEqual(filter, { student: STUDENT_ID });
    return {
      populate: async (paths) => {
        assert.equal(paths, 'course term assessmentHistory.term');
        return state.records;
      },
    };
  });
  t.mock.method(Course, 'find', (filter) => {
    assert.deepEqual(filter, { majors: MAJOR_ID });
    return {
      populate: async (path, fields) => {
        assert.equal(path, 'prerequisites');
        assert.equal(fields, 'code');
        return state.catalogue;
      },
    };
  });
  t.mock.method(CourseOffering, 'find', (filter) => {
    state.offeringFilter = filter;
    return {
      populate: async (path) => {
        assert.equal(path, 'term');
        return state.offerings;
      },
    };
  });
  return state;
}

async function history({ studentId = STUDENT_ID, user = { _id: STUDENT_ID, role: 'advising_student' } } = {}) {
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    // Match the JSON representation received by the frontend.
    json(body) { this.body = JSON.parse(JSON.stringify(body)); return this; },
  };
  await getAcademicHistory({ params: { studentId }, user }, res);
  return { status: res.statusCode, body: res.body };
}

// One 4-hour course and the given attempts, oldest first: [[status, grade], ...].
const SINGLE = course(20, 'CSEN 120', 2, 2, 0);
async function single(t, attempts) {
  const state = setup(t);
  state.catalogue = [SINGLE];
  state.records = attempts.map(([status, grade], index) => record(SINGLE, `Winter ${2020 + index}`, status, grade));
  const { student, history: sections } = (await history()).body;
  return { student, sections };
}

test('academic history returns the stored GPA or null when not backfilled', async (t) => {
  const state = setup(t);
  state.student.gpa = 87 / 30;
  assert.equal((await history()).body.student.gpa, state.student.gpa);
  delete state.student.gpa;
  assert.equal((await history()).body.student.gpa, null);
});

test('Req #54 isolated academic history', async (t) => {
  await t.test('production route keeps authentication and its API path', async () => {
    // Read only; do not import server.js because it bootstraps MongoDB.
    const routes = await readFile(new URL('../routes/academicRecordRoutes.js', import.meta.url), 'utf8');
    assert.match(routes, /router\.get\('\/:studentId', requireAuth, getAcademicHistory\)/);
    const server = await readFile(new URL('../server.js', import.meta.url), 'utf8');
    assert.match(server, /app\.use\('\/api\/academic-history', academicRecordRoutes\)/);
  });

  await t.test('an advising student can view their own history', async (t) => {
    setup(t);
    assert.equal((await history()).status, 200);
  });

  // Advising students: only the account in the token, checked before anything is read.
  for (const [name, requester, target] of [
    ['another advising student', SECOND_STUDENT_ID, STUDENT_ID],
    ['the reverse direction', STUDENT_ID, SECOND_STUDENT_ID],
    ['a normal student', STUDENT_ID, NORMAL_STUDENT_ID],
    ['a malformed ID', STUDENT_ID, 'not-an-id'],
  ]) {
    await t.test(`an advising student cannot view the history of ${name}`, async (t) => {
      const state = setup(t);
      const response = await history({ studentId: target, user: { _id: requester, role: 'advising_student' } });
      assert.deepEqual(response, { status: 403, body: { error: 'You can only view your own academic history' } });
      assert.equal(state.reads, 0);
    });
  }

  for (const role of ['advisor', 'coordinator']) {
    await t.test(`${role} can view an advising student history`, async (t) => {
      setup(t);
      assert.equal((await history({ user: { _id: OTHER_ID, role } })).status, 200);
    });
  }

  for (const role of ['normal_student', 'administrator']) {
    await t.test(`${role} is forbidden`, async (t) => {
      const state = setup(t);
      const response = await history({ user: { _id: OTHER_ID, role } });
      assert.deepEqual(response, { status: 403, body: { error: 'You do not have permission to view academic history' } });
      assert.equal(state.reads, 0);
    });
  }

  for (const role of ['advisor', 'coordinator']) {
    for (const studentId of ['not-an-id', '12345']) {
      await t.test(`${role}: malformed student ID "${studentId}" returns 400`, async (t) => {
        const state = setup(t);
        assert.deepEqual(await history({ studentId, user: { _id: OTHER_ID, role } }),
          { status: 400, body: { error: 'Invalid student ID' } });
        assert.equal(state.reads, 0);
      });
    }
  }

  await t.test('nonexistent student returns 404', async (t) => {
    const state = setup(t);
    state.student = null;
    assert.deepEqual(await history({ user: { _id: OTHER_ID, role: 'advisor' } }),
      { status: 404, body: { error: 'Student not found' } });
  });

  for (const targetRole of ['normal_student', 'advisor', 'coordinator', 'administrator', 'staff']) {
    for (const role of ['advisor', 'coordinator']) {
      await t.test(`${role}: a ${targetRole} target returns 400`, async (t) => {
        const state = setup(t);
        state.student.role = targetRole;
        assert.deepEqual(await history({ user: { _id: OTHER_ID, role } }),
          { status: 400, body: { error: 'Target user is not an advising student' } });
      });
    }
  }

  await t.test('summary shows the student, advisor, current semester and hours', async (t) => {
    setup(t);
    const { student } = (await history()).body;
    assert.equal(student.fullName, 'Test Student');
    assert.equal(student.studentId, '61-1234');
    assert.equal(student.currentSemester, 5);
    assert.deepEqual(student.assignedAdvisor, { fullName: 'Advisor One', email: 'advisor.one@guc.edu.eg' });
    // Passed courses only: CSEN 101 (4) + CSEN 105 retaken (3), counted once.
    assert.equal(student.completedHours, 7);
    // Remaining: CSEN 102 (4) + CSEN 103 (2) + CSEN 104 (2) + CSEN 107 (4).
    assert.equal(student.remainingCreditHours, 12);
  });

  await t.test('a student without an advisor shows no advisor', async (t) => {
    const state = setup(t);
    state.advisor = null;
    assert.equal((await history()).body.student.assignedAdvisor, null);
  });

  await t.test('completed courses list every completed result with its term and grade', async (t) => {
    setup(t);
    assert.deepEqual((await history()).body.history.completed, [
      { code: 'CSEN 101', name: 'CSEN 101 name', term: 'Winter 2024', grade: 'A', status: 'completed' },
      { code: 'CSEN 102', name: 'CSEN 102 name', term: 'Winter 2024', grade: 'F', status: 'completed' },
      { code: 'CSEN 103', name: 'CSEN 103 name', term: 'Spring 2025', grade: 'U', status: 'completed' },
      { code: 'CSEN 105', name: 'CSEN 105 name', term: 'Winter 2024', grade: 'F', status: 'completed' },
      { code: 'CSEN 105', name: 'CSEN 105 name', term: 'Winter 2025', grade: 'B', status: 'completed' },
    ]);
  });

  await t.test('current courses list in-progress courses without a grade', async (t) => {
    setup(t);
    assert.deepEqual((await history()).body.history.inProgress, [
      { code: 'CSEN 106', name: 'CSEN 106 name', term: 'Winter 2025', status: 'in-progress' },
    ]);
  });

  await t.test('remaining courses exclude passed and current courses only', async (t) => {
    const state = setup(t);
    const { remaining } = (await history()).body.history;
    // F, U, unattended-only and never-taken courses remain; passed (even after a retake) and current do not.
    assert.deepEqual(remaining.map((entry) => entry.code), ['CSEN 102', 'CSEN 103', 'CSEN 104', 'CSEN 107']);
    assert.deepEqual(state.offeringFilter, { course: { $in: [id(2), id(3), id(4), id(7)] } });
  });

  await t.test('an unattended-only course is remaining, not completed', async (t) => {
    setup(t);
    const { history: sections } = (await history()).body;
    assert.ok(sections.remaining.some((entry) => entry.code === 'CSEN 104'));
    assert.ok(!sections.completed.some((entry) => entry.code === 'CSEN 104'));
    assert.ok(!sections.inProgress.some((entry) => entry.code === 'CSEN 104'));
  });

  await t.test('each remaining course shows its credit hours, prerequisites and offering seasons', async (t) => {
    setup(t);
    const remaining = (await history()).body.history.remaining;
    const untaken = remaining.find((entry) => entry.code === 'CSEN 107');
    assert.equal(untaken.name, 'CSEN 107 name');
    assert.equal(untaken.creditHours, 4);
    assert.deepEqual(untaken.prerequisites, ['CSEN 101'], 'prerequisites are shown as course codes');
    assert.deepEqual(untaken.offeringSeasons, ['Winter', 'Spring'], 'each season once, in offering order');
    const failed = remaining.find((entry) => entry.code === 'CSEN 102');
    assert.deepEqual(failed.prerequisites, []);
    assert.deepEqual(failed.offeringSeasons, [], 'an invalid term name gives no season');
  });

  await t.test('archived courses are never remaining, but a passed archived course still counts', async (t) => {
    const state = setup(t);
    const archived = (n, code, lectureHours, tutorialHours, labHours) =>
      ({ ...course(n, code, lectureHours, tutorialHours, labHours), isArchived: true });
    const archivedPassed = archived(8, 'CSEN 108', 2, 0, 0); // 2 hours, passed before it was deleted
    const archivedFailed = archived(9, 'CSEN 109', 2, 2, 0); // failed before it was deleted
    const archivedUntaken = archived(10, 'CSEN 110', 2, 2, 0); // never taken
    state.catalogue = [...CATALOGUE, archivedPassed, archivedFailed, archivedUntaken];
    state.records = [
      ...RECORDS,
      record(archivedPassed, 'Winter 2024', 'completed', 'A'),
      record(archivedFailed, 'Winter 2024', 'completed', 'F'),
    ];
    const { student, history: sections } = (await history()).body;
    assert.deepEqual(sections.remaining.map((entry) => entry.code), ['CSEN 102', 'CSEN 103', 'CSEN 104', 'CSEN 107']);
    assert.deepEqual(state.offeringFilter, { course: { $in: [id(2), id(3), id(4), id(7)] } },
      'no offerings are read for archived courses');
    assert.equal(student.completedHours, 9, 'CSEN 101 (4) + CSEN 105 (3) + archived CSEN 108 (2)');
    assert.equal(student.remainingCreditHours, 12, 'archived courses add no remaining hours');
    // The student's own results for archived courses stay in their history.
    assert.ok(sections.completed.some((entry) => entry.code === 'CSEN 108' && entry.grade === 'A'));
    assert.ok(sections.completed.some((entry) => entry.code === 'CSEN 109' && entry.grade === 'F'));
  });

  await t.test('prerequisites are course codes in their stored order; missing references are left out', async (t) => {
    const state = setup(t);
    const withPrerequisites = course(11, 'CSEN 111', 2, 2, 0, [
      { _id: id(1), code: 'CSEN 101' },
      null, // a referenced course that no longer exists
      { _id: id(12), code: 'MATH 103' },
      { _id: id(13) }, // no code available
    ]);
    state.catalogue = [...CATALOGUE, withPrerequisites];
    const remaining = (await history()).body.history.remaining;
    assert.deepEqual(remaining.find((entry) => entry.code === 'CSEN 111').prerequisites, ['CSEN 101', 'MATH 103']);
    for (const entry of remaining) {
      for (const prerequisite of entry.prerequisites) {
        assert.ok(!/^[a-f0-9]{24}$/i.test(prerequisite), `${entry.code}: no database IDs`);
      }
    }
  });

  for (const grade of ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D']) {
    await t.test(`grade ${grade} counts as passed`, async (t) => {
      const { student, sections } = await single(t, [['completed', grade]]);
      assert.equal(student.completedHours, 4);
      assert.deepEqual(sections.remaining, []);
    });
  }

  for (const grade of [' b+ ', 'a-', '\tD\n', 'c+']) {
    await t.test(`grade ${JSON.stringify(grade)} is trimmed and uppercased, then counts as passed`, async (t) => {
      const { student, sections } = await single(t, [['completed', grade]]);
      assert.equal(student.completedHours, 4);
      assert.deepEqual(sections.remaining, []);
      assert.equal(sections.completed[0].grade, grade, 'the stored grade is shown unchanged');
    });
  }

  for (const [name, grade] of [
    ['F', 'F'], ['U', 'U'], ['W', 'W'], ['I', 'I'], ['lowercase f', ' f '],
    ['empty', ''], ['blank', '   '], ['null', null], ['missing', undefined],
    ['unknown letter E', 'E'], ['unknown text PASS', 'PASS'], ['near miss A++', 'A++'], ['near miss D--', 'D--'],
    ['a number', 2], ['an object', {}],
  ]) {
    await t.test(`grade ${name} does not count as passed`, async (t) => {
      const { student, sections } = await single(t, [['completed', grade]]);
      assert.equal(student.completedHours, 0);
      assert.equal(student.remainingCreditHours, 4);
      assert.deepEqual(sections.remaining.map((entry) => entry.code), ['CSEN 120']);
      assert.equal(sections.completed.length, 1, 'the attempt stays in Completed');
    });
  }

  for (const [name, attempts] of [
    ['F then B', [['completed', 'F'], ['completed', 'B']]],
    ['B then F', [['completed', 'B'], ['completed', 'F']]],
    ['U then D', [['completed', 'U'], ['completed', 'D']]],
    ['F, W, then C+', [['completed', 'F'], ['completed', 'W'], ['completed', 'C+']]],
    ['passed twice', [['completed', 'A'], ['completed', 'B']]],
  ]) {
    await t.test(`retake ${name}: passed, hours counted once`, async (t) => {
      const { student, sections } = await single(t, attempts);
      assert.equal(student.completedHours, 4);
      assert.deepEqual(sections.remaining, []);
      assert.equal(sections.completed.length, attempts.length, 'every attempt stays in Completed');
    });
  }

  for (const [name, attempts] of [
    ['F then W', [['completed', 'F'], ['completed', 'W']]],
    ['W then I', [['completed', 'W'], ['completed', 'I']]],
    ['F then unattended', [['completed', 'F'], ['unattended']]],
  ]) {
    await t.test(`retake ${name}: still not passed and remaining`, async (t) => {
      const { student, sections } = await single(t, attempts);
      assert.equal(student.completedHours, 0);
      assert.deepEqual(sections.remaining.map((entry) => entry.code), ['CSEN 120']);
    });
  }

  await t.test('a course being retaken after F is current, not remaining or passed', async (t) => {
    const { student, sections } = await single(t, [['completed', 'F'], ['in-progress']]);
    assert.equal(student.completedHours, 0);
    assert.deepEqual(sections.remaining, []);
    assert.deepEqual(sections.inProgress.map((entry) => entry.code), ['CSEN 120']);
    assert.deepEqual(sections.completed.map((entry) => entry.grade), ['F'], 'the failed attempt stays in Completed');
  });

  await t.test('a grade on an in-progress record is not a pass', async (t) => {
    const { student, sections } = await single(t, [['in-progress', 'A']]);
    assert.equal(student.completedHours, 0);
    assert.deepEqual(sections.remaining, []);
    assert.equal(sections.inProgress.length, 1);
  });

  // Electives (#54, step 4): no elective choice is stored anywhere yet, so every
  // available elective is shown as an option and adds no remaining hours.
  const elective = (n, code, extra = {}) => ({ ...course(n, code, 2, 2, 0), courseType: 'ELECTIVE', ...extra });

  await t.test('available electives are listed as labelled options without adding remaining hours', async (t) => {
    const state = setup(t);
    const option = elective(30, 'CSEN 930', { prerequisites: [{ _id: id(1), code: 'CSEN 101' }] });
    const lowercase = elective(31, 'CSEN 931', { courseType: ' elective ' });
    const failed = elective(32, 'CSEN 932');
    const archivedOption = elective(33, 'CSEN 933', { isArchived: true });
    state.catalogue = [...CATALOGUE, option, lowercase, failed, archivedOption];
    state.records = [...RECORDS, record(failed, 'Winter 2024', 'completed', 'F')];
    state.offerings = [...OFFERINGS,
      { course: option._id, term: { name: 'Winter 2025' } },
      { course: option._id, term: { name: 'Spring 2026' } }];
    const { student, history: sections } = (await history()).body;
    const labelled = sections.remaining.filter((entry) => entry.name.endsWith(' (If chosen as elective)'));
    assert.deepEqual(labelled.map((entry) => entry.code), ['CSEN 930', 'CSEN 931', 'CSEN 932']);
    assert.deepEqual(sections.remaining.find((entry) => entry.code === 'CSEN 930'), {
      code: 'CSEN 930', name: 'CSEN 930 name (If chosen as elective)', creditHours: 4,
      prerequisites: ['CSEN 101'], offeringSeasons: ['Winter', 'Spring'],
    });
    assert.equal(student.remainingCreditHours, 12, 'elective options add no remaining hours');
    assert.equal(student.completedHours, 7);
    assert.equal(option.name, 'CSEN 930 name', 'the stored course name is not changed');
    assert.ok(!sections.remaining.some((entry) => entry.code === 'CSEN 933'), 'archived electives are not options');
    assert.ok(sections.completed.some((entry) => entry.code === 'CSEN 932' && entry.name === 'CSEN 932 name' && entry.grade === 'F'),
      'the failed attempt is shown under its normal name');
  });

  await t.test('passed and current electives are not options; a passed elective counts once', async (t) => {
    const state = setup(t);
    const passed = elective(34, 'CSEN 934');
    const current = elective(35, 'CSEN 935');
    state.catalogue = [...CATALOGUE, passed, current];
    state.records = [...RECORDS,
      record(passed, 'Winter 2024', 'completed', 'F'),
      record(passed, 'Winter 2025', 'completed', 'B+'),
      record(passed, 'Spring 2025', 'completed', 'A'),
      record(current, 'Winter 2025', 'in-progress')];
    const { student, history: sections } = (await history()).body;
    assert.ok(!sections.remaining.some((entry) => ['CSEN 934', 'CSEN 935'].includes(entry.code)));
    assert.equal(student.completedHours, 11, '7 + the passed elective (4), counted once');
    assert.equal(student.remainingCreditHours, 12);
    assert.ok(sections.completed.filter((entry) => entry.code === 'CSEN 934').every((entry) => entry.name === 'CSEN 934 name'));
    assert.deepEqual(sections.inProgress.find((entry) => entry.code === 'CSEN 935'),
      { code: 'CSEN 935', name: 'CSEN 935 name', term: 'Winter 2025', status: 'in-progress' });
  });

  await t.test('core and humanities courses keep their names and count toward remaining hours', async (t) => {
    const state = setup(t);
    state.catalogue = [...CATALOGUE,
      { ...course(36, 'CSEN 936', 2, 2, 0), courseType: 'CORE' },
      { ...course(37, 'HUMA 101', 2, 0, 0), courseType: 'HUMA' }];
    const { student, history: sections } = (await history()).body;
    assert.ok(sections.remaining.every((entry) => !entry.name.includes('(If chosen as elective)')));
    assert.equal(student.remainingCreditHours, 12 + 4 + 2);
  });

  await t.test('a database failure returns 500', async (t) => {
    const state = setup(t);
    state.failRecords = true;
    assert.deepEqual(await history(), { status: 500, body: { error: 'Internal server error' } });
  });

  await t.test('connection, query and write guards are active', async (t) => {
    setup(t);
    assert.throws(() => mongoose.connect('mongodb://forbidden'), /forbidden/);
    assert.throws(() => mongoose.createConnection('mongodb://forbidden'), /forbidden/);
    assert.throws(() => User.findOne().exec(), /forbidden/);
    for (const model of [AcademicRecord, Course, CourseOffering, User]) {
      assert.throws(() => model.create({}), /forbidden/);
      assert.throws(() => model.updateOne({}, {}), /forbidden/);
      assert.throws(() => model.deleteMany({}), /forbidden/);
    }
  });

  // Known gaps. These are reminders only: they test nothing and are not evidence
  // that Req #54 is complete.
  await t.test('unfilled elective slots add required hours once, rather than every catalogue option', async (t) => {
    const state = setup(t); state.student.currentSemester = 9;
    state.major = { _id: MAJOR_ID, requiredElectivesBySemester: [{ semester: 9, count: 2 }, { semester: 10, count: 2 }] };
    state.catalogue = [...CATALOGUE, elective(60, 'ELCT901'), elective(61, 'ELCT902'), elective(62, 'ELCT903')];
    const result = await history();
    assert.equal(result.status, 200);
    assert.equal(result.body.electiveProgress.requiredTotal, 4);
    assert.equal(result.body.student.remainingCreditHours, 12 + 16);
    state.records = [...RECORDS, record(state.catalogue.at(-1), 'Winter 2026', 'in-progress')];
    const current = await history();
    assert.equal(current.body.electiveProgress.activeRegistrationCount, 1);
    assert.equal(current.body.student.remainingCreditHours, 12 + 12);
    assert.ok(current.body.history.inProgress.some((row) => row.code === 'ELCT903' && !row.name.includes('If chosen')));
  });
});

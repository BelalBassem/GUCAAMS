import assert from 'node:assert/strict';
import test from 'node:test';
import Course from '../models/courseModel.js';
import {
  extractCourseCsvFile,
  parseNormalizedCourseCsv,
  persistCourseImportRows,
  validateCourseImportRows,
} from '../controllers/courseImportController.js';

const CSEN = {
  _id: '64a000000000000000000001',
  name: 'Computer Science and Engineering',
};
const DMET = {
  _id: '64a000000000000000000002',
  name: 'Digital Media Engineering and Technology',
};
const HEADER = 'Semester,Major,Name,Code,LectureHours,TutorialHours,LabHours,Type,Prerequisite1,Prerequisite2,Prerequisite3';

function importPlan(rows, majors = [CSEN, DMET], existingCourses = []) {
  return validateCourseImportRows(
    parseNormalizedCourseCsv(`${HEADER}\n${rows}`),
    majors,
    existingCourses,
  );
}

test('pairs normalized slash-separated semesters with full major names and maps fields to Course', async () => {
  const plan = importPlan(
    '1/2,Computer Science and Engineering / Digital Media Engineering and Technology,"Intro, Part I",PAIR101,2,2,0,CORE,,,',
  );

  assert.deepEqual(plan.rowErrors, []);
  assert.deepEqual(plan.rows[0].majors, [CSEN._id, DMET._id]);
  assert.deepEqual(plan.rows[0].recommendedSemesters, [
    { major: CSEN._id, semester: 1 },
    { major: DMET._id, semester: 2 },
  ]);

  const course = new Course({
    ...plan.rows[0],
    prerequisites: [],
  });
  await course.validate();
  assert.equal(course.courseType, 'CORE');
  assert.equal(course.name, 'Intro, Part I');
});

test('matches major names without regard to case or whitespace', () => {
  const plan = importPlan(
    '3/4, computerscienceandengineering / DIGITAL   MEDIA ENGINEERING AND TECHNOLOGY,Pair,PAIR102,1,0,0,ELECTIVE,,,',
  );

  assert.deepEqual(plan.rowErrors, []);
  assert.deepEqual(plan.rows[0].recommendedSemesters.map((entry) => entry.semester), [3, 4]);
});

test('requires full major names and reports unknown and ambiguous matches by CSV row', () => {
  const unknown = importPlan('1,CSEN,Unknown,UNK101,1,0,0,CORE,,,');
  assert.ok(unknown.rowErrors.some((error) => error.row === 2 && /not found/.test(error.message)));

  const duplicateCSEN = { ...CSEN, _id: '64a000000000000000000003' };
  const ambiguous = importPlan(
    '1,Computer Science and Engineering,Ambiguous,AMB101,1,0,0,CORE,,,',
    [CSEN, duplicateCSEN, DMET],
  );
  assert.ok(ambiguous.rowErrors.some((error) => error.row === 2 && /more than one/.test(error.message)));
});

test('rejects old or incomplete headers and reports the header row', () => {
  const oldFormat = parseNormalizedCourseCsv('Course Code,Course Title,Lecture Hours\nCSEN,Intro,2');
  assert.ok(oldFormat.rowErrors.some((error) => error.row === 1 && /Missing required columns/.test(error.message)));
});

test('reports mismatched semester and major counts and invalid course fields', () => {
  const plan = importPlan('1/2,Computer Science and Engineering,Invalid,INV101,-1,0,0,OTHER,,,');

  assert.ok(plan.rowErrors.some((error) => error.row === 2 && /one semester per major/.test(error.message)));
  assert.ok(plan.rowErrors.some((error) => error.row === 2 && /LectureHours/.test(error.message)));
  assert.ok(plan.rowErrors.some((error) => error.row === 2 && /Type must be/.test(error.message)));
});

test('accepts prerequisite codes in the same file and rejects missing or self prerequisites', () => {
  const valid = parseNormalizedCourseCsv(
    `${HEADER}\n1,Computer Science and Engineering,First,PRE101,1,0,0,CORE,,,\n2,Computer Science and Engineering,Second,PRE201,1,0,0,CORE,PRE101,,`,
  );
  const validPlan = validateCourseImportRows(valid, [CSEN], []);
  assert.deepEqual(validPlan.rowErrors, []);
  assert.deepEqual(validPlan.rows[1].prerequisiteCodes, ['PRE101']);

  const invalid = importPlan('1,Computer Science and Engineering,Self,SELF101,1,0,0,CORE,SELF101,,\n1,Computer Science and Engineering,Missing,MIS101,1,0,0,CORE,NOPE101,,');
  assert.ok(invalid.rowErrors.some((error) => error.row === 2 && /cannot be its own/.test(error.message)));
  assert.ok(invalid.rowErrors.some((error) => error.row === 3 && /not in the catalogue/.test(error.message)));
});

test('rejects duplicate course codes in the uploaded file after normalization', () => {
  const plan = importPlan(
    '1,Computer Science and Engineering,First,DUP101,1,0,0,CORE,,,\n2,Computer Science and Engineering,Second, dup101 ,1,0,0,CORE,,,',
  );

  assert.ok(plan.rowErrors.some((error) => error.row === 3 && /appears more than once/.test(error.message)));
});

test('upserts by code, resolves prerequisite IDs, counts writes and preserves archive status', async () => {
  class FakeCourse {
    static nextId = 1;
    static instances = [];

    constructor(fields = {}) {
      Object.assign(this, fields);
      this._id = `new-course-${FakeCourse.nextId++}`;
      this.isNew = true;
      FakeCourse.instances.push(this);
    }

    set(fields) {
      Object.assign(this, fields);
    }

    async save({ session }) {
      this.savedSession = session;
      this.isNew = false;
    }
  }

  const existingPrerequisite = { _id: 'existing-prereq-id', code: 'PRE101', isNew: false };
  const existingCourse = {
    _id: 'existing-course-id',
    code: 'OLD101',
    isNew: false,
    isArchived: true,
    set(fields) { Object.assign(this, fields); },
    async save({ session }) { this.savedSession = session; },
  };
  const rows = [
    {
      code: 'NEW101', name: 'New', lectureHours: 1, tutorialHours: 0, labHours: 0,
      courseType: 'CORE', majors: [CSEN._id], recommendedSemesters: [{ major: CSEN._id, semester: 1 }],
      prerequisiteCodes: ['PRE101'],
    },
    {
      code: 'OLD101', name: 'Updated', lectureHours: 2, tutorialHours: 0, labHours: 0,
      courseType: 'HUMA', majors: [DMET._id], recommendedSemesters: [{ major: DMET._id, semester: 2 }],
      prerequisiteCodes: [],
    },
  ];
  const session = { id: 'transaction-session' };

  const counts = await persistCourseImportRows(
    rows,
    [existingPrerequisite, existingCourse],
    session,
    FakeCourse,
  );

  assert.deepEqual(counts, { created: 1, updated: 1 });
  assert.equal(existingCourse.isArchived, true);
  assert.equal(existingCourse.name, 'Updated');
  assert.equal(existingCourse.savedSession, session);
  const createdCourse = FakeCourse.instances.find((course) => course.code === 'NEW101');
  assert.deepEqual(createdCourse.prerequisites, [existingPrerequisite._id]);
  assert.equal(createdCourse.savedSession, session);
});

test('extracts the multipart file field and enforces the uploaded file size limit', () => {
  const boundary = 'unit-test-boundary';
  const contents = Buffer.from(`${HEADER}\n1,Computer Science and Engineering,Test,TST101,1,0,0,CORE,,,`);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="courses.csv"\r\nContent-Type: text/csv\r\n\r\n`),
    contents,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  assert.equal(extractCourseCsvFile(body, `multipart/form-data; boundary=${boundary}`), contents.toString());
  assert.throws(
    () => extractCourseCsvFile(Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="large.csv"\r\n\r\n`), Buffer.alloc(2 * 1024 * 1024 + 1), Buffer.from(`\r\n--${boundary}--\r\n`)]), `multipart/form-data; boundary=${boundary}`),
    /2 MB or smaller/,
  );
});

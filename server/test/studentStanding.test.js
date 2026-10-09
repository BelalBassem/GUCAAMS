import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateStudentStanding, dependencyBlocks, expectedTermName, intakeFromStudentId, standingChanges } from '../config/studentStanding.js';
import { calculateStudentGpa } from '../config/studentGpa.js';
import { startStudentStandingJob } from '../config/studentStandingJob.js';

const student = { _id: 'student', studentId: '67-1234', role: 'normal_student', major: 'major', currentSemester: 3 };
const term = (_id, name, start, end, extra = {}) => ({ _id, name, termStart: new Date(start), termEnd: new Date(end), ...extra });
const terms = [term('origin', 'Winter 2025', '2025-09-01Z', '2026-01-15Z'),
  term('spring', 'Spring 2026', '2026-02-01Z', '2026-06-30Z'),
  term('current', 'Winter 2026', '2026-09-01Z', '2027-01-15Z', { isActive: true }),
  term('first', 'Spring Makeup 2026', '2026-02-01Z', '2026-02-15Z', { makeupAttemptNumber: 1, makeupForTerms: ['origin'] }),
  term('final', 'Summer Makeup 2026', '2026-08-01Z', '2026-08-31T23:59:59.999Z', { makeupAttemptNumber: 2, makeupForTerms: ['origin', 'spring'] }),
  term('nextFinal', 'Summer Makeup 2027', '2027-08-01Z', '2027-08-31Z', { makeupAttemptNumber: 2, makeupForTerms: ['current'] })];
const course = (_id, semester = 1, prerequisites = []) => ({ _id, code: _id.toUpperCase(), courseType: 'CORE',
  majors: ['major'], recommendedSemesters: [{ major: 'major', semester }], lectureHours: 2, tutorialHours: 1, labHours: 0, prerequisites });
const courses = [course('one'), course('two'), course('three'), course('four', 3, ['one'])];
const record = (id, grade, origin = 'origin') => ({ course: id, term: origin, status: 'completed', grade });
const standing = (records, extra = {}) => calculateStudentStanding({ student, courses, terms, records, asOf: new Date('2026-10-09Z'), ...extra });

test('intake decoding and curriculum chronology include Spring and older cohorts', () => {
  assert.equal(intakeFromStudentId('62-1234').season, 'Spring');
  assert.equal(intakeFromStudentId('61-1234').season, 'Winter');
  assert.equal(intakeFromStudentId('63-1234').season, 'Summer');
  assert.equal(expectedTermName({ studentId: '49-1234' }, 1), 'Winter 2019');
  assert.equal(expectedTermName({ studentId: '59-1234' }, 1), 'Spring 2023');
  assert.equal(expectedTermName({ studentId: '59-1234' }, 8), 'Winter 2026');
  for (const prefix of [59, 62, 65, 68]) assert.ok(standing([], { student: { ...student, studentId: `${prefix}-1234` } }).advisingReasons.includes('SPRING_INTAKE'));
  for (const prefix of [61, 63, 70]) assert.ok(!standing([], { student: { ...student, studentId: `${prefix}-1234` } }).advisingReasons.includes('SPRING_INTAKE'));
});
test('all failure codes have GPA five; missing registrations never contribute a grade', () => {
  for (const grade of ['F', 'FF', 'FA', 'FX', 'FC', 'ABS']) assert.equal(calculateStudentGpa([{ ...record('one', grade), course: courses[0] }]).gpa, 5);
  const result = standing([]);
  assert.equal(result.gpa, null);
  assert.ok(result.advisingReasons.includes('FAILED_COURSES'));
  assert.ok(!result.advisingReasons.includes('MISSED_SEMESTER'));
  assert.ok(!result.advisingReasons.includes('UNREGISTERED_COURSES'));
});
test('three unresolved courses must each be overdue; first-makeup results alone do not qualify', () => {
  const records = [record('one', 'F'), record('two', 'FF'), record('three', 'FA')];
  assert.ok(!standing(records, { asOf: new Date('2026-03-01Z') }).advisingReasons.includes('FAILED_COURSES'));
  assert.ok(!standing(records, { asOf: new Date('2026-08-31T23:59:59.999Z') }).advisingReasons.includes('FAILED_COURSES'));
  assert.ok(standing(records).advisingReasons.includes('FAILED_COURSES'));
  const mixed = standing([record('one', 'A'), record('two', 'F')]);
  assert.ok(!mixed.advisingReasons.includes('FAILED_COURSES'));
  assert.equal(mixed.advisingEvidence.filter((row) => row.overdue).length, 2);
});
test('later repeats do not reset origins and passing results resolve a course', () => {
  const records = [record('one', 'F'), record('one', 'FF', 'current')];
  assert.equal(standing(records).advisingEvidence.find((row) => row.courseId === 'one').originTerm, 'Winter 2025');
  assert.equal(standing(records).advisingEvidence.filter((row) => row.overdue).length, 3);
  records.push(record('one', 'A', 'current'));
  assert.ok(!standing(records).advisingReasons.includes('FAILED_COURSES'));
});
test('one overdue prerequisite independently blocks progression, with approval required during the first year', () => {
  const records = [record('two', 'A'), record('three', 'A'), { ...record('one', 'FF'), courseworkGrade: 'D' }];
  assert.ok(standing(records).advisingReasons.includes('PREREQUISITE_BLOCKED'));
  assert.ok(!standing(records).advisingReasons.includes('FAILED_COURSES'));
  assert.ok(!standing(records, { asOf: new Date('2026-03-01Z') }).advisingReasons.includes('PREREQUISITE_BLOCKED'));
  const approval = { course: 'four', prerequisite: 'one', term: 'current', basis: 'PASSING_COURSEWORK' };
  assert.ok(!standing(records, { approvals: [approval] }).advisingReasons.includes('PREREQUISITE_BLOCKED'));
  assert.ok(standing(records, { approvals: [{ ...approval, revokedAt: new Date() }] }).advisingReasons.includes('PREREQUISITE_BLOCKED'));
  const termById = new Map(terms.map((row) => [row._id, row]));
  assert.deepEqual(dependencyBlocks(courses[3], terms[2], records, [], termById), ['one']);
  assert.deepEqual(dependencyBlocks(courses[3], terms[2], records, [approval], termById), []);
});
test('corequisites require concurrent registration and dual dependencies also allow prior completion', () => {
  const byId = new Map(terms.map((row) => [row._id, row]));
  const coreq = { ...courses[3], prerequisites: [], corequisites: ['one'] };
  assert.deepEqual(dependencyBlocks(coreq, terms[2], [record('one', 'A')], [], byId), ['one']);
  assert.deepEqual(dependencyBlocks(coreq, terms[2], [{ course: 'one', term: 'current', status: 'in-progress' }], [], byId), []);
  assert.deepEqual(dependencyBlocks({ ...coreq, prerequisites: ['one'] }, terms[2], [record('one', 'A')], [], byId), []);
});
test('probation uses the exact boundary, unions manual reasons, and never demotes advising students', () => {
  const boundary = standing([record('one', 'D+')]);
  assert.ok(boundary.advisingReasons.includes('PROBATION'));
  assert.equal(boundary.academicStanding, 'Probation');
  assert.ok(standing([record('one', 'D')]).advisingReasons.includes('PROBATION'));
  const person = { ...student, role: 'advising_student', advisingReasons: ['TRANSFER', 'PROBATION'] };
  const result = standing(courses.slice(0, 3).map((row) => record(row._id, 'A')), { student: person });
  assert.equal(result.role, 'advising_student');
  assert.equal(result.academicStanding, 'Good Standing');
  assert.deepEqual(result.advisingReasons, ['TRANSFER']);
  const changes = standingChanges(person, result);
  assert.deepEqual(changes.classificationHistory[0].previousReasons, ['TRANSFER', 'PROBATION']);
  assert.deepEqual(standingChanges({ ...person, ...changes }, result), {});
});
test('current missing registration is ignored before the drop deadline; advanced enrollment uses its actual term', () => {
  const firstYear = { ...student, studentId: '70-1234', currentSemester: 1 };
  const result = standing([], { student: firstYear, asOf: new Date('2026-09-20Z') });
  assert.equal(result.advisingEvidence.length, 0);
  assert.ok(standing([{ course: 'four', term: 'current', status: 'in-progress' }], { student: firstYear }).advisingReasons.includes('ADVANCED_COURSES'));
});
test('daily job is opt-in and schedules the next UTC midnight', () => {
  let callback; let delay; let called = 0;
  assert.equal(typeof startStudentStandingJob({ enabled: false }), 'function');
  const stop = startStudentStandingJob({ enabled: true, now: () => new Date('2026-10-09T23:59:00Z'),
    schedule(work, ms) { callback = work; delay = ms; return { unref() {} }; }, run: async () => { called += 1; } });
  assert.equal(delay, 60000); stop();
  assert.equal(typeof callback, 'function'); assert.equal(called, 0);
});

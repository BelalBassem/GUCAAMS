import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import AcademicRecord from '../models/academicRecordModel.js';
import User from '../models/userModel.js';
import ProbationWarning from '../models/probationWarningModel.js';
import { probationStreak, warnIfProbationStreak } from '../controllers/probationWarningService.js';

// Run with: node --import ./test/noDatabase.js --test test/req118.test.js
// #118 - email a probation warning after two consecutive probation semesters (cumulative GPA >= 3.70).

// The mailer caches one transporter, so it is replaced once and each test sets the outbox behaviour.
let outbox = [];
let mailFails = false;
mock.method(nodemailer, 'createTransport', () => ({
  async sendMail(message) { if (mailFails) throw new Error('smtp down'); outbox.push(message); },
}));

const STUDENT = new mongoose.Types.ObjectId('000000000000000000000001');
const oid = () => new mongoose.Types.ObjectId();
const term = (name, termEnd) => ({ _id: oid(), name, termEnd: new Date(termEnd) });
const W25 = term('Winter 2025', '2026-01-31Z');
const S26 = term('Spring 2026', '2026-06-30Z');
const SUM26 = term('Summer Round 1 2026', '2026-08-31Z');
const W26 = term('Winter 2026', '2027-01-31Z');
const course = { lectureHours: 2, tutorialHours: 2, labHours: 0 };
const rec = (t, grade, status = 'completed') => ({ term: t, grade, status, course });

function setup(t, { records, warned = false, email = 'student@student.guc.edu.eg', createError = null } = {}) {
  outbox = [];
  mailFails = false;
  const state = { created: [], deleted: [], existsFilter: null };
  const query = (value) => ({ select() { return this; }, populate() { return this; }, lean() { return this; },
    then(done, reject) { return Promise.resolve(value).then(done, reject); } });
  t.mock.method(AcademicRecord, 'find', () => query(records));
  t.mock.method(User, 'findById', () => query(email ? { _id: STUDENT, fullName: 'Test Student', email } : null));
  t.mock.method(ProbationWarning, 'exists', async (filter) => { state.existsFilter = filter; return warned ? { _id: oid() } : null; });
  t.mock.method(ProbationWarning, 'create', async (doc) => {
    if (createError) throw createError;
    const row = { _id: oid(), ...doc };
    state.created.push(row);
    return row;
  });
  t.mock.method(ProbationWarning, 'deleteOne', async (filter) => { state.deleted.push(filter); return { deletedCount: 1 }; });
  t.mock.method(console, 'error', () => {});
  return state;
}

// ---- The rule

test('two consecutive probation semesters form a streak, newest first, with cumulative GPAs', () => {
  const streak = probationStreak([rec(W25, 'D'), rec(S26, 'D+')]);
  assert.deepEqual(streak.map((row) => row.term.name), ['Spring 2026', 'Winter 2025']);
  assert.equal(streak[1].gpa, 4);
  assert.equal(streak[0].gpa, 3.85);
});

test('one probation semester is not enough', () => {
  assert.equal(probationStreak([rec(W25, 'A'), rec(S26, 'F')]), null);
  assert.equal(probationStreak([rec(S26, 'F')]), null);
});

test('the check uses cumulative GPA, so a bad semester after a good history is not a streak', () => {
  // Spring alone is D (4.0) but the cumulative GPA at the end of Spring is 2.5.
  assert.equal(probationStreak([rec(W25, 'A'), rec(S26, 'D')]), null);
});

test('a semester is checked only when all of the student\'s courses in it have a grade', () => {
  // Winter 2025 is good (3.0) and Spring 2026 is probation (4.0). Winter 2026 still has an ungraded course,
  // so the latest complete semester is Spring: a single probation semester, no warning yet.
  assert.equal(probationStreak([rec(W25, 'C'), rec(S26, 'F'), rec(W26, 'F'), rec(W26, null, 'in-progress')]), null);
  // Once the last Winter grade is in, Spring and Winter form a streak.
  assert.equal(probationStreak([rec(W25, 'C'), rec(S26, 'F'), rec(W26, 'F'), rec(W26, 'F')]).length, 2);
});

test('summer courses count in the GPA but are not semesters, so Spring and Winter stay consecutive', () => {
  const streak = probationStreak([rec(S26, 'F'), rec(SUM26, 'D'), rec(W26, 'D')]);
  assert.deepEqual(streak.map((row) => row.term.name), ['Winter 2026', 'Spring 2026']);
  // A summer-only probation does not create a semester of its own.
  assert.equal(probationStreak([rec(S26, 'A'), rec(SUM26, 'F')]), null);
});

test('a corrected or makeup grade is counted by its current value', () => {
  // Winter's F was replaced by a makeup A: cumulative 1.0 and 1.0, no streak.
  assert.equal(probationStreak([rec(W25, 'A'), rec(S26, 'A')]), null);
  // Spring corrected from D to A: Winter F (5.0) then cumulative 3.0 at the end of Spring.
  assert.equal(probationStreak([rec(W25, 'F'), rec(S26, 'A')]), null);
});

// ---- Sending

test('a new streak sends one warning email and saves a ProbationWarning row', async (t) => {
  const state = setup(t, { records: [rec(W25, 'D'), rec(S26, 'D+')] });
  const warning = await warnIfProbationStreak(STUDENT);
  assert.equal(state.created.length, 1);
  assert.deepEqual({ ...state.created[0], _id: undefined }, { _id: undefined, student: STUDENT, term: S26._id, previousTerm: W25._id,
    gpa: 3.85, previousGpa: 4, email: 'student@student.guc.edu.eg' });
  assert.equal(warning, state.created[0]);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].to, 'student@student.guc.edu.eg');
  assert.equal(outbox[0].subject, 'Academic probation warning');
  assert.match(outbox[0].text, /4\.00 at the end of Winter 2025 and 3\.85 at the end of Spring 2026/);
  assert.match(outbox[0].text, /termination/);
  assert.deepEqual(state.deleted, []);
});

test('no streak: nothing is saved or sent', async (t) => {
  const state = setup(t, { records: [rec(W25, 'A'), rec(S26, 'D')] });
  assert.equal(await warnIfProbationStreak(STUDENT), null);
  assert.equal(state.created.length, 0);
  assert.equal(outbox.length, 0);
});

test('once per streak: a warning for any semester in the streak stops a second email', async (t) => {
  const state = setup(t, { records: [rec(W25, 'D'), rec(S26, 'D'), rec(W26, 'D')], warned: true });
  assert.equal(await warnIfProbationStreak(STUDENT), null);
  assert.deepEqual(state.existsFilter.term.$in.map(String), [W26, S26, W25].map((row) => String(row._id)));
  assert.equal(outbox.length, 0);
});

test('two grade entries at the same moment: the duplicate row means only one email', async (t) => {
  setup(t, { records: [rec(W25, 'D'), rec(S26, 'D')], createError: Object.assign(new Error('dup'), { code: 11000 }) });
  assert.equal(await warnIfProbationStreak(STUDENT), null);
  assert.equal(outbox.length, 0);
});

test('a failed email removes the row so the next grade entry retries, and never throws', async (t) => {
  const state = setup(t, { records: [rec(W25, 'D'), rec(S26, 'D')] });
  mailFails = true;
  assert.equal(await warnIfProbationStreak(STUDENT), null);
  assert.equal(state.created.length, 1);
  assert.deepEqual(state.deleted, [{ _id: state.created[0]._id }]);
  assert.equal(console.error.mock.callCount(), 1);
});

test('a failed database read is logged and swallowed, so the grade that triggered it still succeeds', async (t) => {
  setup(t, { records: [] });
  t.mock.method(AcademicRecord, 'find', () => { throw new Error('db down'); });
  assert.equal(await warnIfProbationStreak(STUDENT), null);
  assert.equal(console.error.mock.callCount(), 1);
});

test('a student without an email is skipped', async (t) => {
  const state = setup(t, { records: [rec(W25, 'D'), rec(S26, 'D')], email: null });
  assert.equal(await warnIfProbationStreak(STUDENT), null);
  assert.equal(state.created.length, 0);
});

test('two Winter records do not form a streak when the intervening Spring is missing', () => {
  assert.equal(probationStreak([rec(W25, 'F'), rec(W26, 'F')]), null);
});

test('an incomplete main semester breaks the streak even if a later semester is fully graded', () => {
  assert.equal(probationStreak([rec(W25, 'F'), rec(S26, null, 'in-progress'), rec(W26, 'F')]), null);
});

test('a new two-semester streak after a gap is checked independently of old warning records', async (t) => {
  const spring27 = term('Spring 2027', '2027-06-30Z');
  const state = setup(t, { records: [rec(W25, 'F'), rec(W26, 'F'), rec(spring27, 'F')] });
  const warning = await warnIfProbationStreak(STUDENT);
  assert.equal(warning?.term, spring27._id);
  assert.equal(warning?.previousTerm, W26._id);
  assert.deepEqual(state.existsFilter.term.$in, [spring27._id, W26._id]);
  assert.equal(outbox.length, 1);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import {
  buildScheduleTestUsers, preflightScheduleTestUsers, runScheduleTestUserSeed,
  SCHEDULE_TEST_COUNTS, SCHEDULE_TEST_PASSWORD, SCHEDULE_TEST_SEMESTER_PREFIXES,
} from '../seedScheduleTestUsers.js';

const id = () => new mongoose.Types.ObjectId();
const majors = () => [{ _id: id(), name: 'Computer Science and Engineering' }];
const copy = (value) => JSON.parse(JSON.stringify(value));

test('test cohorts have 36 normal and 4 advising CSEN users in each odd semester', async () => {
  const available = majors();
  const rows = buildScheduleTestUsers(available);
  assert.equal(rows.length, 200);
  assert.equal(new Set(rows.map((row) => row.fullName)).size, 200);
  assert.equal(new Set(rows.map((row) => row.email)).size, 200);
  assert.equal(new Set(rows.map((row) => row.studentId)).size, 200);
  for (const [semester, prefix] of Object.entries(SCHEDULE_TEST_SEMESTER_PREFIXES)) {
    const cohort = rows.filter((row) => row.currentSemester === Number(semester));
    assert.equal(cohort.length, SCHEDULE_TEST_COUNTS.normal_student + SCHEDULE_TEST_COUNTS.advising_student);
    assert.equal(cohort.filter((row) => row.role === 'normal_student').length, 36);
    assert.equal(cohort.filter((row) => row.role === 'advising_student').length, 4);
    assert.ok(cohort.every((row) => row.studentId.startsWith(`${prefix}-`)));
    assert.ok(cohort.every((row) => row.currentSemester % 2 === 1));
  }
  assert.ok(rows.some((row) => row.email === 'schedule.test.normal.01@student.guc.edu.eg'));
  for (const row of rows) {
    assert.equal(row.major, available[0]._id);
    assert.equal(row.isActive, true);
    assert.match(row.studentId, /^(70|67|64|61|58)-\d{4}$/);
    assert.ok(row.email.endsWith('@student.guc.edu.eg'));
    assert.equal(row.assignedAdvisor, undefined);
    assert.equal(row.advisorHistory, undefined);
    await new User({ ...row, password: SCHEDULE_TEST_PASSWORD }).validate();
  }
  assert.throws(() => buildScheduleTestUsers([]), /CSEN major is missing/);
  assert.throws(() => buildScheduleTestUsers([...available, { ...available[0], _id: id() }]), /CSEN major is ambiguous/);
});

test('student ID allocation avoids other users, retains valid seed IDs, and is deterministic', () => {
  const available = majors();
  const initial = buildScheduleTestUsers(available);
  const occupied = { email: 'unrelated@student.guc.edu.eg', role: 'normal_student', studentId: initial[0].studentId };
  const retainedEmail = 'schedule.test.normal.01@student.guc.edu.eg';
  const retained = { ...initial.find((row) => row.email === retainedEmail), studentId: '61-9999' };
  const rows = buildScheduleTestUsers(available, [occupied, retained]);
  assert.notEqual(rows[0].studentId, occupied.studentId);
  assert.equal(rows.find((row) => row.email === retainedEmail).studentId, retained.studentId);
  assert.deepEqual(buildScheduleTestUsers(available, [occupied, retained]), rows);
  assert.doesNotThrow(() => preflightScheduleTestUsers(rows, [occupied, retained]));
  assert.throws(() => preflightScheduleTestUsers([{ ...rows[0], studentId: occupied.studentId }], [occupied]), /already taken/);
  assert.throws(() => preflightScheduleTestUsers(rows, [{ ...rows[0], role: 'staff' }]), /different role/);
});

function memoryDatabase(t) {
  const stored = new Map();
  const writes = [];
  const logs = [];
  t.mock.method(User, 'find', () => ({
    select: async () => [...stored.values()].map((value) => User.hydrate(copy(value))),
  }));
  const indexes = t.mock.method(User, 'createIndexes', async () => {
    assert.equal(User.collection.name, 'users');
  });
  t.mock.method(User.collection, 'insertOne', async (document) => {
    assert.ok(![...stored.values()].some((user) => user.studentId === document.studentId));
    writes.push(['insert', document.email]);
    stored.set(String(document._id), copy(document));
    return { acknowledged: true, insertedId: document._id };
  });
  t.mock.method(User.collection, 'updateOne', async (filter, update) => {
    const existing = stored.get(String(filter._id));
    assert.ok(existing);
    assert.ok(![...stored.values()].some((user) => user._id !== String(filter._id)
      && user.studentId === update.$set?.studentId));
    writes.push(['update', existing.email]);
    Object.assign(existing, copy(update.$set ?? {}));
    for (const field of Object.keys(update.$unset ?? {})) delete existing[field];
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
  const available = majors();
  const options = { readMajors: async () => available, log: (line) => logs.push(line) };
  return { stored, writes, logs, indexes, options };
}

test('seed creates hashed accounts once and reruns without duplicates or touching other users', async (t) => {
  const f = memoryDatabase(t);
  const unrelated = { _id: String(id()), fullName: 'Unrelated Student', email: 'unrelated@student.guc.edu.eg',
    role: 'normal_student', isActive: true, studentId: '61-1000', password: 'unrelated-hash' };
  f.stored.set(unrelated._id, copy(unrelated));
  const first = await runScheduleTestUserSeed(f.options);
  assert.deepEqual(first, { created: 200, updated: 0, unchanged: 0, total: 200 });
  assert.deepEqual(f.stored.get(unrelated._id), unrelated);
  const seeded = [...f.stored.values()].filter((user) => user.email !== unrelated.email);
  assert.equal(seeded.length, 200);
  assert.ok(seeded.every((user) => /^\$2[aby]\$/.test(user.password)));
  assert.equal(await User.hydrate(seeded[0]).comparePassword(SCHEDULE_TEST_PASSWORD), true);
  const before = copy([...f.stored.values()]);
  const second = await runScheduleTestUserSeed(f.options);
  assert.deepEqual(second, { created: 0, updated: 0, unchanged: 200, total: 200 });
  assert.deepEqual([...f.stored.values()], before);
  assert.equal(f.writes.filter(([method]) => method === 'insert').length, 200);
  assert.equal(f.indexes.mock.callCount(), 2);
});

test('missing major and seed email conflicts perform no writes', async (t) => {
  const f = memoryDatabase(t);
  await assert.rejects(runScheduleTestUserSeed({ ...f.options, readMajors: async () => [] }), /CSEN major is missing/);
  const row = buildScheduleTestUsers(await f.options.readMajors())[0];
  f.stored.set(String(id()), { ...row, _id: String(id()), role: 'staff', password: 'unused' });
  await assert.rejects(runScheduleTestUserSeed(f.options), /already belongs to a different role/);
  assert.equal(f.writes.length, 0);
  assert.equal(f.indexes.mock.callCount(), 0);
});

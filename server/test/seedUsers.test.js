import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import User, { STUDENT_ROLES } from '../models/userModel.js';
import { buildSeedUsers, preflightSeedUsers, runUserSeed, SEED_PASSWORD } from '../seedUsers.js';
import { TEACHING_ROLES } from '../config/teachingMajors.js';

const id = () => new mongoose.Types.ObjectId();
const majors = () => [{ _id: id(), name: 'Computer Science and Engineering' }, { _id: id(), name: 'Digital Media Engineering and Technology' }];
const copy = (value) => JSON.parse(JSON.stringify(value));
function mockMajorReferences(t, available) {
  t.mock.method(mongoose.connection.collection('majors'), 'findOne', async ({ _id }) =>
    available.find((major) => String(major._id) === String(_id)) ?? null);
}

test('dataset has all 58 distinct names, correct role counts, valid student profiles and domains', async (t) => {
  const available = majors();
  mockMajorReferences(t, available);
  const rows = buildSeedUsers(available);
  assert.equal(rows.length, 58);
  assert.equal(new Set(rows.map((row) => row.fullName)).size, 58);
  assert.equal(new Set(rows.map((row) => row.email)).size, 58);
  assert.deepEqual(Object.fromEntries([...new Set(rows.map((row) => row.role))].map((role) => [role, rows.filter((row) => row.role === role).length])), {
    normal_student: 30, advising_student: 10, staff: 10, advisor: 5, coordinator: 2, administrator: 1,
  });
  const students = rows.filter((row) => STUDENT_ROLES.includes(row.role));
  assert.equal(new Set(students.map((row) => row.studentId)).size, 40);
  const olderStudents = students.filter((row) => /^(55|52|49)-/.test(row.studentId));
  assert.equal(olderStudents.length, 3);
  assert.ok(olderStudents.every((row) => row.role === 'advising_student'));
  assert.deepEqual(olderStudents.map((row) => [row.studentId.split('-')[0], row.currentSemester]), [
    ['55', 11], ['52', 13], ['49', 15],
  ]);
  const teachers = rows.filter((row) => TEACHING_ROLES.includes(row.role));
  assert.equal(teachers.length, 17);
  assert.equal(teachers.filter((row) => String(row.teachingMajor) === String(available[0]._id)).length, 13);
  assert.equal(teachers.filter((row) => String(row.teachingMajor) === String(available[1]._id)).length, 4);
  for (const row of rows) {
    assert.equal(row.isActive, true);
    assert.equal(row.assignedAdvisor, undefined);
    assert.equal(row.advisorHistory, undefined);
    if (STUDENT_ROLES.includes(row.role)) {
      assert.match(row.studentId, row.role === 'advising_student'
        ? /^(49|52|55|58|61|64|67|70)-\d{4}$/ : /^(58|61|64|67|70)-\d{4}$/);
      assert.ok(available.some((major) => String(major._id) === String(row.major)));
      const expectedSemesters = { '49': 15, '52': 13, '55': 11, '58': 9, '61': 7, '64': 5, '67': 3, '70': 1 };
      assert.equal(row.currentSemester, expectedSemesters[row.studentId.split('-')[0]]);
      assert.equal(row.currentSemester % 2, 1);
      assert.ok(row.email.endsWith('@student.guc.edu.eg'));
    } else {
      assert.ok(row.email.endsWith('@guc.edu.eg'));
      assert.equal(row.studentId, undefined);
      assert.equal(row.major, undefined);
      assert.equal(row.currentSemester, undefined);
    }
    if (!TEACHING_ROLES.includes(row.role)) assert.equal(row.teachingMajor, undefined);
    await new User({ ...row, password: SEED_PASSWORD }).validate();
  }
});

test('teaching major model validation checks allowed roles and existing canonical major records', async (t) => {
  const available = [...majors(), { _id: id(), name: 'Architecture' }];
  mockMajorReferences(t, available);
  for (const role of TEACHING_ROLES) {
    for (const major of available.slice(0, 2)) {
      await new User({ fullName: 'Teacher', email: 'teacher@guc.edu.eg', role, password: SEED_PASSWORD, teachingMajor: major._id }).validate();
    }
    for (const teachingMajor of [available[2]._id, id()]) {
      await assert.rejects(new User({ fullName: 'Teacher', email: 'teacher@guc.edu.eg', role, password: SEED_PASSWORD, teachingMajor }).validate(), /existing CSEN or DMET/);
    }
  }
  await assert.rejects(new User({ fullName: 'Student', email: 'student@student.guc.edu.eg', role: 'normal_student',
    password: SEED_PASSWORD, major: available[0]._id, teachingMajor: available[0]._id }).validate(), /Only staff, advisors and coordinators/);
});

test('student choices are deterministic and valid existing majors survive order/addition changes', () => {
  const available = majors();
  const first = buildSeedUsers(available);
  assert.deepEqual(buildSeedUsers([...available].reverse()), first);
  const extended = [...available, { _id: id(), name: 'Another Major' }];
  assert.deepEqual(buildSeedUsers(extended, first), first);
  const invalid = first.map((row) => ({ ...row, ...(row.major ? { major: id() } : {}) }));
  assert.ok(buildSeedUsers(available, invalid).filter((row) => row.major)
    .every((row) => available.some((major) => String(major._id) === String(row.major))));
});

test('preflight rejects email/role and student ID conflicts and accepts matching reruns', () => {
  const rows = buildSeedUsers(majors());
  assert.doesNotThrow(() => preflightSeedUsers(rows, rows));
  assert.throws(() => preflightSeedUsers(rows, [{ ...rows[0], role: 'advising_student' }]), /already has role/);
  assert.throws(() => preflightSeedUsers(rows, [{ ...rows[0], email: 'unrelated@student.guc.edu.eg' }]), /already belongs/);
  assert.throws(() => buildSeedUsers([]), /No existing majors/);
});

test('student IDs reserve database owners, preserve matching cohort IDs, and stay stable on reruns', () => {
  const available = majors();
  const initial = buildSeedUsers(available);
  const student = initial[0];
  const unrelated = { email: 'other@student.guc.edu.eg', studentId: student.studentId, role: 'normal_student' };
  const allocated = buildSeedUsers(available, [unrelated]);
  assert.notEqual(allocated[0].studentId, unrelated.studentId);
  assert.equal(allocated[0].studentId.split('-')[0], student.studentId.split('-')[0]);
  assert.equal(allocated[0].currentSemester, student.currentSemester);
  assert.deepEqual(buildSeedUsers(available, [...allocated, unrelated]), allocated);
  assert.doesNotThrow(() => preflightSeedUsers(allocated, [unrelated]));

  const existing = { ...student, studentId: `${student.studentId.split('-')[0]}-9999` };
  const retained = buildSeedUsers(available, [existing, unrelated]);
  assert.equal(retained[0].studentId, existing.studentId);
  assert.deepEqual(buildSeedUsers(available, [...retained, unrelated]), retained);

  // Moving accounts cannot donate their old IDs until all individual saves finish.
  const moving = { ...initial[1], studentId: student.studentId };
  const migrated = buildSeedUsers(available, [moving]);
  assert.notEqual(migrated[0].studentId, moving.studentId);
  assert.equal(migrated[1].studentId.split('-')[0], initial[1].studentId.split('-')[0]);
  assert.doesNotThrow(() => preflightSeedUsers(migrated, [moving]));
});

function memoryDatabase(t) {
  const stored = new Map();
  const logs = [];
  const writes = [];
  t.mock.method(User, 'find', () => ({ select: async () => [...stored.values()].map((value) => User.hydrate(copy(value))) }));
  const indexes = t.mock.method(User, 'createIndexes', async () => { assert.equal(User.collection.name, 'users'); });
  t.mock.method(User.collection, 'insertOne', async (document) => {
    assert.ok(!document.studentId || ![...stored.values()].some((user) => user.studentId === document.studentId), 'student ID is already stored');
    writes.push(['insert', document.email]);
    stored.set(String(document._id), copy(document));
    return { acknowledged: true, insertedId: document._id };
  });
  t.mock.method(User.collection, 'updateOne', async (filter, update) => {
    assert.ok(stored.has(String(filter._id)));
    const document = stored.get(String(filter._id));
    assert.ok(!update.$set?.studentId || ![...stored.values()].some((user) => user._id !== String(filter._id) && user.studentId === update.$set.studentId), 'student ID is already stored');
    writes.push(['update', document.email]);
    Object.assign(document, copy(update.$set ?? {}));
    for (const field of Object.keys(update.$unset ?? {})) delete document[field];
    for (const [field, amount] of Object.entries(update.$inc ?? {})) document[field] = (document[field] ?? 0) + amount;
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
  const available = majors();
  mockMajorReferences(t, available);
  const options = { readMajors: async () => available, log: (line) => logs.push(line) };
  return { stored, logs, writes, indexes, options };
}

test('real save hooks hash passwords; reruns preserve IDs, skip unchanged users and remove advisor links', async (t) => {
  const f = memoryDatabase(t);
  // An unrelated existing user must survive byte-for-byte.
  const unrelated = { _id: String(id()), fullName: 'Unrelated Account', email: 'unrelated@guc.edu.eg', role: 'administrator', isActive: true, password: 'not-a-seed-account' };
  f.stored.set(unrelated._id, copy(unrelated));
  const first = await runUserSeed(f.options);
  assert.deepEqual(first, { created: 58, updated: 0, unchanged: 0, total: 58 });
  assert.equal(f.stored.size, 59);
  const seeded = [...f.stored.values()].filter((user) => user.email !== unrelated.email);
  for (const user of seeded) {
    assert.notEqual(user.password, SEED_PASSWORD);
    assert.match(user.password, /^\$2[aby]\$/);
  }
  // Exercise actual bcrypt/model authentication for every seeded account.
  assert.ok((await Promise.all(seeded.map((user) => User.hydrate(user).comparePassword(SEED_PASSWORD)))).every(Boolean));
  const before = copy([...f.stored.values()]);
  const second = await runUserSeed(f.options);
  assert.deepEqual(second, { created: 0, updated: 0, unchanged: 58, total: 58 });
  assert.deepEqual([...f.stored.values()], before);
  assert.equal(f.writes.length, 58);

  const students = seeded.filter((user) => user.role === 'normal_student');
  const replacementPrefixes = ['58', '61', '64'];
  let replacementIndex = 0;
  for (const [index, user] of students.entries()) {
    if (index % 6 !== 0) {
      assert.equal(user.studentId.split('-')[0], ['55', '58', '61', '64', '67', '70'][index % 6]);
      continue;
    }
    assert.equal(user.studentId.split('-')[0], replacementPrefixes[replacementIndex++ % 3]);
    user.studentId = `55-${user.studentId.split('-')[1]}`;
    user.currentSemester = 11;
  }
  const migrated = await runUserSeed(f.options);
  assert.deepEqual(migrated, { created: 0, updated: 5, unchanged: 53, total: 58 });
  // Updated accounts retain identity and all other fields; save refreshes updatedAt.
  const withoutUpdatedAt = ({ updatedAt, ...user }) => user;
  assert.deepEqual([...f.stored.values()].map(withoutUpdatedAt), before.map(withoutUpdatedAt));

  const advising = seeded.find((user) => user.role === 'advising_student');
  const advisor = seeded.find((user) => user.role === 'advisor');
  const administrator = seeded.find((user) => user.role === 'administrator');
  advising.isActive = false;
  advising.currentSemester = 2; // A rerun must overwrite the previous random semester.
  advising.password = await bcrypt.hash('old-password', 10);
  advising.assignedAdvisor = advisor._id;
  advising.advisorHistory = [{ advisor: advisor._id, assignedBy: administrator._id, assignedAt: new Date().toISOString() }];
  const third = await runUserSeed(f.options);
  assert.deepEqual(third, { created: 0, updated: 1, unchanged: 57, total: 58 });
  const updated = f.stored.get(advising._id);
  assert.equal(updated.isActive, true);
  assert.equal(updated.currentSemester, buildSeedUsers(await f.options.readMajors()).find((row) => row.email === updated.email).currentSemester);
  assert.equal(updated.assignedAdvisor, undefined);
  assert.equal(updated.advisorHistory, undefined);
  assert.equal(updated.tokenVersion, 1);
  assert.equal(await User.hydrate(updated).comparePassword(SEED_PASSWORD), true);
  assert.deepEqual(f.stored.get(unrelated._id), unrelated);
  assert.equal(f.logs.some((line) => line.includes(SEED_PASSWORD)), false);
  assert.ok(f.logs.some((line) => line.includes(`${administrator.fullName} <${administrator.email}>`)));
});

test('preflight errors never reach user writes or index creation', async (t) => {
  const f = memoryDatabase(t);
  await assert.rejects(runUserSeed({ ...f.options, readMajors: async () => [] }), /No existing majors/);
  const available = await f.options.readMajors();
  for (const invalid of [[available[0]], [...available, { ...available[1], _id: id() }]]) {
    await assert.rejects(runUserSeed({ ...f.options, readMajors: async () => invalid }), /Teaching major.*(missing|ambiguous)/);
  }
  const rows = buildSeedUsers(await f.options.readMajors());
  const conflict = { ...rows[0], _id: String(id()), role: 'advising_student', password: 'unused' };
  f.stored.set(conflict._id, conflict);
  await assert.rejects(runUserSeed(f.options), /already has role/);
  f.stored.clear();
  assert.equal(f.indexes.mock.callCount(), 0);
  assert.equal(f.writes.length, 0);
  await assert.rejects(runUserSeed({ UserModel: { collection: { name: 'majors' } } }), /outside the users collection/);
});

test('seed avoids an occupied ID without modifying its owner or creating duplicates on reruns', async (t) => {
  const f = memoryDatabase(t);
  const preferred = buildSeedUsers(await f.options.readMajors())[0];
  const owner = { _id: String(id()), email: 'other@student.guc.edu.eg', studentId: preferred.studentId,
    fullName: 'Other Student', role: 'normal_student', password: 'unused' };
  f.stored.set(owner._id, copy(owner));
  assert.deepEqual(await runUserSeed(f.options), { created: 58, updated: 0, unchanged: 0, total: 58 });
  assert.deepEqual(f.stored.get(owner._id), owner);
  const seeded = [...f.stored.values()].find((user) => user.email === preferred.email);
  assert.notEqual(seeded.studentId, owner.studentId);
  const before = copy([...f.stored.values()]);
  assert.deepEqual(await runUserSeed(f.options), { created: 0, updated: 0, unchanged: 58, total: 58 });
  assert.deepEqual([...f.stored.values()], before);
});

test('seed backfills every teaching-role account including inactive users and preserves their other fields', async (t) => {
  const f = memoryDatabase(t);
  const original = TEACHING_ROLES.map((role, index) => ({
    _id: String(id()), fullName: `Existing ${role}`, email: `extra${index}@guc.edu.eg`, role,
    isActive: index !== 0, password: 'existing-password-hash', tokenVersion: 9, resetOtpAttempts: 0,
    academicStanding: 'Keep this value', teachingMajor: String(id()),
  }));
  for (const user of original) f.stored.set(user._id, copy(user));
  assert.deepEqual(await runUserSeed(f.options), { created: 58, updated: 3, unchanged: 0, total: 61 });
  const available = await f.options.readMajors();
  for (const [index, user] of original.entries()) {
    const { teachingMajor, updatedAt, ...other } = f.stored.get(user._id);
    const { teachingMajor: oldMajor, ...expected } = user;
    assert.deepEqual(other, expected);
    assert.equal(teachingMajor, String(available[index === 2 ? 1 : 0]._id));
  }
  const before = copy([...f.stored.values()]);
  assert.deepEqual(await runUserSeed(f.options), { created: 0, updated: 0, unchanged: 61, total: 61 });
  assert.deepEqual([...f.stored.values()], before);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import Major, { CURRICULUM_LAST_SEMESTER } from '../models/majorModel.js';

// Run with: node --import ./test/noDatabase.js --test test/majorModel.test.js
const FACULTY_ID = new mongoose.Types.ObjectId();
const base = () => ({ name: 'Computer Science and Engineering', faculty: FACULTY_ID });
const errorsOf = async (values) => {
  try { await new Major(values).validate(); return {}; } catch (error) { return error.errors; }
};

test('Major model: per-semester elective requirements (#61)', async (t) => {
  t.beforeEach((t) => {
    const forbidden = () => { throw new Error('Database access is forbidden in Major model tests'); };
    t.mock.method(mongoose, 'connect', forbidden);
    t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
    t.mock.method(mongoose.Model.prototype, 'save', forbidden);
  });

  await t.test('the curriculum limit is semester 10', () => {
    assert.equal(CURRICULUM_LAST_SEMESTER, 10);
  });

  await t.test('a new major without the field stays unconfigured', async () => {
    const major = new Major(base());
    await major.validate();
    assert.equal(major.requiredElectivesBySemester, undefined);
    assert.ok(!('requiredElectivesBySemester' in major.toObject()));
  });

  await t.test('a stored major without the field is not given [] when read', () => {
    const major = Major.hydrate({ _id: new mongoose.Types.ObjectId(), ...base() });
    assert.equal(major.requiredElectivesBySemester, undefined);
    assert.ok(!('requiredElectivesBySemester' in major.toObject()));
  });

  await t.test('a configured empty list stays [] (configured, no electives)', async () => {
    const created = new Major({ ...base(), requiredElectivesBySemester: [] });
    await created.validate();
    assert.deepEqual(created.toObject().requiredElectivesBySemester, []);
    const stored = Major.hydrate({ _id: new mongoose.Types.ObjectId(), ...base(), requiredElectivesBySemester: [] });
    assert.deepEqual(stored.toObject().requiredElectivesBySemester, []);
  });

  await t.test('valid entries are accepted and kept exactly as entered', async () => {
    const entries = [{ semester: 9, count: 2 }, { semester: 10, count: 3 }, { semester: 1, count: 0 }];
    const major = new Major({ ...base(), requiredElectivesBySemester: entries });
    await major.validate();
    assert.deepEqual(major.toObject().requiredElectivesBySemester, entries);
  });

  await t.test('only some semesters may be listed; missing ones are not filled in', async () => {
    // The controller treats an unlisted semester as 0; the model must not add entries.
    const major = new Major({ ...base(), requiredElectivesBySemester: [{ semester: 9, count: 2 }] });
    await major.validate();
    assert.deepEqual(major.toObject().requiredElectivesBySemester, [{ semester: 9, count: 2 }]);
  });

  for (const semester of [0, -1, 11, 1.5, 'abc']) {
    await t.test(`semester ${JSON.stringify(semester)} is rejected`, async () => {
      const errors = await errorsOf({ ...base(), requiredElectivesBySemester: [{ semester, count: 1 }] });
      assert.ok(errors['requiredElectivesBySemester.0.semester']);
    });
  }

  for (const count of [-1, 1.5, 'abc']) {
    await t.test(`count ${JSON.stringify(count)} is rejected`, async () => {
      const errors = await errorsOf({ ...base(), requiredElectivesBySemester: [{ semester: 9, count }] });
      assert.ok(errors['requiredElectivesBySemester.0.count']);
    });
  }

  for (const [name, entry, path] of [
    ['missing semester', { count: 1 }, 'requiredElectivesBySemester.0.semester'],
    ['missing count', { semester: 9 }, 'requiredElectivesBySemester.0.count'],
  ]) {
    await t.test(`an entry with a ${name} is rejected`, async () => {
      const errors = await errorsOf({ ...base(), requiredElectivesBySemester: [entry] });
      assert.ok(errors[path]);
    });
  }

  await t.test('a duplicate semester is rejected', async () => {
    const errors = await errorsOf({ ...base(), requiredElectivesBySemester: [{ semester: 9, count: 1 }, { semester: 9, count: 2 }] });
    assert.match(errors.requiredElectivesBySemester.message, /only once/);
  });

  await t.test('name and faculty are still required; the unique index is unchanged', async () => {
    const errors = await errorsOf({});
    assert.ok(errors.name);
    assert.ok(errors.faculty);
    assert.ok(Major.schema.indexes().some(([keys, options]) =>
      keys.faculty === 1 && keys.name === 1 && options.unique === true));
  });
});

import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import { getAcademicHistory } from '../controllers/academicRecordController.js';
import { createTerm, updateTerm, archiveTerm } from '../controllers/termController.js';
import { standardScheduleTemplateOptions } from '../controllers/standardScheduleTemplateController.js';
import { deriveTermDetails, serializeOffering } from '../controllers/courseOfferingController.js';

const validTermNames = [
  'Winter 2027', 'Spring 2028', 'Summer Round 1 2028',
  'Summer Round 2 2028', 'Spring Makeup 2028', 'Summer Makeup 2028',
];

const values = () => ({
  name: 'Winter 2027',
  termStart: '2027-01-01', termEnd: '2027-06-01',
  teachingStart: '2027-01-15', teachingEnd: '2027-05-15',
  advisingStart: '2027-02-01', advisingEnd: '2027-03-01',
  scheduleSwapStart: '2027-02-15', scheduleSwapEnd: '2027-03-15',
});
const pairs = [
  ['termStart', 'termEnd'],
  ['teachingStart', 'teachingEnd'],
  ['advisingStart', 'advisingEnd'],
  ['scheduleSwapStart', 'scheduleSwapEnd'],
];
function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { return this; },
  };
}
const unexpected = (error) => { throw error; };

function mockTransaction(t) {
  const session = {
    withTransaction: async (work) => work(),
    endSession: t.mock.fn(async () => {}),
  };
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({}));
  t.mock.method(AcademicTerm, 'init', async () => AcademicTerm);
  t.mock.method(mongoose, 'startSession', async () => session);
  return session;
}

test('model and API share exact season/year validation with offering metadata', async () => {
  for (const name of validTermNames) {
    await new AcademicTerm({ ...values(), name }).validate();
    assert.deepEqual(deriveTermDetails(name), {
      season: name.slice(0, -5),
      academicYear: '2027/2028',
    });
  }
  for (const name of [
    'Autumn 2027', 'winter 2027', 'Winter2027', 'Winter  2027',
    ' Winter 2027', 'Winter 2027 ', 'Winter 2027\n', 'Winter 27', 'Winter 0000',
    'Summer 2028', 'Summer Round 3 2028', 'Summer Round1 2028',
    'Spring makeup 2028', 'Summer  Makeup 2028',
  ]) {
    await assert.rejects(new AcademicTerm({ ...values(), name }).validate(), /Term name must be/);
    const res = response();
    await createTerm({ body: { ...values(), name } }, res, unexpected);
    assert.equal(res.statusCode, 400, name);
    assert.equal(deriveTermDetails(name), null);
  }
});

test('all eight dates are required and each pair allows equality and cross-window overlap', async () => {
  await new AcademicTerm(values()).validate();
  const equalDates = Object.fromEntries(pairs.flat().map((field) => [field, '2027-01-01']));
  await new AcademicTerm({ ...values(), ...equalDates }).validate();
  for (const [start, end] of pairs) {
    if (start !== 'termStart') await new AcademicTerm({ ...values(), [end]: values()[start] }).validate();
    await assert.rejects(
      new AcademicTerm({ ...values(), [start]: '2028-01-01' }).validate(),
      /end must be on or after its start|must be within/,
    );
    for (const field of [start, end]) {
      const body = values();
      delete body[field];
      await assert.rejects(new AcademicTerm(body).validate(), /required/);
      const res = response();
      await createTerm({ body }, res, unexpected);
      assert.equal(res.statusCode, 400);
    }
  }
});

test('create accepts the new contract and rejects legacy fields and archive changes', async (t) => {
  mockTransaction(t);
  t.mock.method(AcademicTerm.prototype, 'save', async function () { return this; });
  t.mock.method(AcademicTerm, 'create', async (body) => {
    const term = new AcademicTerm(body);
    await term.validate();
    return term;
  });
  const res = response();
  await createTerm({ body: values() }, res, unexpected);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.term.isArchived, false);
  assert.equal(res.body.term.isActive, false);
  assert.ok(res.body.term.termStart instanceof Date);
  assert.equal(AcademicTerm.schema.path('registrationStart'), undefined);
  assert.equal(AcademicTerm.schema.path('registrationEnd'), undefined);
  for (const name of validTermNames) {
    const created = response();
    await createTerm({ body: { ...values(), name } }, created, unexpected);
    assert.equal(created.statusCode, 201);
    assert.equal(created.body.term.name, name);
  }
  for (const body of [
    { ...values(), registrationStart: '2027-01-01' },
    { ...values(), registrationEnd: '2027-06-01' },
    { ...values(), isArchived: true },
    { ...values(), isActive: true },
    undefined,
  ]) {
    const rejected = response();
    await createTerm({ body }, rejected, unexpected);
    assert.equal(rejected.statusCode, 400);
  }
});

test('partial updates validate each changed date against its saved counterpart', async (t) => {
  mockTransaction(t);
  let saved = 0;
  t.mock.method(AcademicTerm, 'findOne', async () => {
    const term = new AcademicTerm(values());
    t.mock.method(term, 'save', async () => {
      await term.validate();
      saved += 1;
      return term;
    });
    return term;
  });
  const id = new AcademicTerm()._id.toString();
  for (const [start, end] of pairs) {
    for (const body of [{ [start]: '2028-01-01' }, { [end]: '2026-01-01' }]) {
      const res = response();
      await updateTerm({ params: { id }, body }, res, unexpected);
      assert.equal(res.statusCode, 400);
    }
  }
  assert.equal(saved, 0);
  const valid = response();
  await updateTerm({ params: { id }, body: { termEnd: '2027-07-01' } }, valid, unexpected);
  assert.equal(valid.statusCode, 200);
  assert.equal(saved, 1);
  for (const name of validTermNames) {
    const renamed = response();
    await updateTerm({ params: { id }, body: { name } }, renamed, unexpected);
    assert.equal(renamed.statusCode, 200);
    assert.equal(renamed.body.term.name, name);
  }
  for (const body of [{ registrationStart: '2027-01-01' }, { isArchived: true }, { name: 'winter 2027' }]) {
    const res = response();
    await updateTerm({ params: { id }, body }, res, unexpected);
    assert.equal(res.statusCode, 400);
  }
});

test('offering metadata and academic history keep round and makeup seasons distinct', async (t) => {
  const courseId = new mongoose.Types.ObjectId();
  const student = {
    _id: new mongoose.Types.ObjectId(),
    major: new mongoose.Types.ObjectId(),
    role: 'advising_student',
    populate: async () => {},
  };
  const course = {
    _id: courseId, code: 'TEST101', name: 'Test Course',
    lectureHours: 1, tutorialHours: 0, labHours: 0, prerequisites: [],
  };
  const offerings = validTermNames.map((name) => ({ course: courseId, term: { name } }));
  t.mock.method(User, 'findById', async () => student);
  t.mock.method(AcademicRecord, 'find', () => ({ populate: async () => [] }));
  t.mock.method(Course, 'find', () => ({ populate: async () => [course] }));
  t.mock.method(CourseOffering, 'find', () => ({ populate: async () => offerings }));
  const res = response();
  await getAcademicHistory({ params: { studentId: String(student._id) }, user: student }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.history.remaining[0].offeringSeasons, validTermNames.map((name) => name.slice(0, -5)));

  for (const name of validTermNames) {
    const offering = { toObject: () => ({ eligibleGroups: [] }), groups: [] };
    const serialized = serializeOffering(offering, course, { name }, []);
    assert.equal(serialized.season, name.slice(0, -5));
    assert.equal(serialized.academicYear, '2027/2028');
  }
});

test('duplicate-name conflicts and soft archive behavior retain their API status codes', async (t) => {
  mockTransaction(t);
  t.mock.method(AcademicTerm.prototype, 'save', async () => { throw Object.assign(new Error('duplicate'), { code: 11000 }); });
  const duplicate = response();
  await createTerm({ body: values() }, duplicate, unexpected);
  assert.equal(duplicate.statusCode, 409);

  const term = new AcademicTerm({ ...values(), isActive: true });
  let query;
  t.mock.method(AcademicTerm, 'findOne', async (filter) => { query = filter; return term; });
  t.mock.method(term, 'save', async () => { await term.validate(); return term; });
  const archived = response();
  await archiveTerm({ params: { id: term._id.toString() } }, archived, unexpected);
  assert.equal(archived.statusCode, 204);
  assert.equal(query.isArchived, false);
  assert.equal(term.isArchived, true);
  assert.equal(term.isActive, false);
});

test('schedule-template options project the new term dates', async (t) => {
  let projection;
  t.mock.method(AcademicTerm, 'find', () => ({
    select(fields) {
      projection = fields.split(' ');
      return { sort: async () => [new AcademicTerm(values())] };
    },
  }));
  t.mock.method(Major, 'find', () => ({ select: () => ({ sort: async () => [] }) }));
  const res = response();
  await standardScheduleTemplateOptions({ query: {} }, res, unexpected);
  assert.equal(res.statusCode, 200);
  assert.ok(projection.includes('termStart'));
  assert.ok(projection.includes('termEnd'));
  assert.ok(projection.includes('teachingStart'));
  assert.ok(projection.includes('teachingEnd'));
  assert.ok(projection.includes('isActive'));
  assert.ok(projection.includes('isArchived'));
  assert.ok(!projection.includes('registrationStart'));
  assert.ok(!projection.includes('registrationEnd'));
});

test('all inner dates accept inclusive bounds and reject dates outside the term', async (t) => {
  mockTransaction(t);
  t.mock.method(AcademicTerm.prototype, 'save', async function () { return this; });
  t.mock.method(AcademicTerm, 'create', async (body) => {
    const term = new AcademicTerm(body);
    await term.validate();
    return term;
  });
  for (const [start, end] of pairs.slice(1)) {
    const boundaries = { ...values(), [start]: values().termStart, [end]: values().termEnd };
    await new AcademicTerm(boundaries).validate();
    const valid = response();
    await createTerm({ body: boundaries }, valid, unexpected);
    assert.equal(valid.statusCode, 201);
    for (const field of [start, end]) {
      for (const date of ['2026-12-31', '2027-06-02']) {
        // Keep the pair ordered to exercise the boundary rule independently.
        const outside = { ...values(), [start]: date, [end]: date };
        await assert.rejects(new AcademicTerm(outside).validate(), (error) => {
          assert.match(error.errors[field].message, /must be within/);
          return true;
        });
        const invalid = response();
        await createTerm({ body: outside }, invalid, unexpected);
        assert.equal(invalid.statusCode, 400);
      }
    }
  }
  // Updating a boundary must also revalidate the already saved inner dates.
  t.mock.method(AcademicTerm, 'findOne', async () => new AcademicTerm(values()));
  const id = new AcademicTerm()._id.toString();
  for (const body of [{ termStart: '2027-02-01' }, { termEnd: '2027-03-01' }]) {
    const res = response();
    await updateTerm({ params: { id }, body }, res, unexpected);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /must be within/);
  }
});

test('activation clears other terms in the same transaction and allows zero active terms', async (t) => {
  const session = mockTransaction(t);
  const oldTerm = new AcademicTerm({ ...values(), isActive: true });
  const newTerm = new AcademicTerm({ ...values(), name: 'Spring 2028' });
  const terms = [oldTerm, newTerm];
  const operations = [];
  t.mock.method(AcademicTerm, 'findOne', async (filter, projection, options) => {
    assert.equal(options.session, session);
    return terms.find((term) => String(term._id) === filter._id && !term.isArchived);
  });
  const clear = t.mock.method(AcademicTerm, 'updateMany', async (filter, update, options) => {
    assert.equal(options.session, session);
    assert.equal(filter.isActive, true);
    assert.equal(update.$set.isActive, false);
    operations.push('deactivate');
    for (const term of terms) {
      if (!term._id.equals(filter._id.$ne) && term.isActive) term.isActive = false;
    }
  });
  for (const term of terms) {
    t.mock.method(term, 'save', async (options) => {
      assert.equal(options.session, session);
      assert.equal(terms.filter((entry) => entry.isActive).length <= 1, true);
      operations.push('save');
      return term;
    });
  }
  let res = response();
  await updateTerm({ params: { id: String(newTerm._id) }, body: { isActive: true } }, res, unexpected);
  assert.equal(res.statusCode, 200);
  assert.equal(oldTerm.isActive, false);
  assert.equal(newTerm.isActive, true);
  assert.deepEqual(operations, ['deactivate', 'save']);

  res = response();
  await updateTerm({ params: { id: String(newTerm._id) }, body: { isActive: false } }, res, unexpected);
  assert.equal(res.statusCode, 200);
  assert.equal(terms.some((term) => term.isActive), false);
  assert.equal(clear.mock.callCount(), 1);
  assert.equal(session.endSession.mock.callCount(), 2);
});

test('active-term uniqueness is indexed and conflicts have a distinct response', async (t) => {
  const index = AcademicTerm.schema.indexes().find(([keys]) => keys.isActive === 1);
  assert.equal(index[1].unique, true);
  assert.deepEqual(index[1].partialFilterExpression, { isActive: true });
  await assert.rejects(new AcademicTerm({ ...values(), isActive: true, isArchived: true }).validate(), /archived term cannot be active/);
  const session = mockTransaction(t);
  t.mock.method(AcademicTerm, 'findOne', async () => new AcademicTerm(values()));
  t.mock.method(AcademicTerm, 'updateMany', async () => {
    throw Object.assign(new Error('active conflict'), { code: 11000, keyPattern: { isActive: 1 } });
  });
  const id = new AcademicTerm()._id.toString();
  const res = response();
  await updateTerm({ params: { id }, body: { isActive: true } }, res, unexpected);
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /Another term is active/);
  assert.equal(session.endSession.mock.callCount(), 1);
  for (const isActive of ['true', 1, null]) {
    const invalid = response();
    await updateTerm({ params: { id }, body: { isActive } }, invalid, unexpected);
    assert.equal(invalid.statusCode, 400);
  }
});

test('invalid activation dates never deactivate another term and missing terms return 404', async (t) => {
  const session = mockTransaction(t);
  const clear = t.mock.method(AcademicTerm, 'updateMany', async () => {});
  const term = new AcademicTerm(values());
  const save = t.mock.method(term, 'save', async () => term);
  const find = t.mock.method(AcademicTerm, 'findOne', async () => term);
  const id = String(term._id);
  const invalid = response();
  await updateTerm({ params: { id }, body: { isActive: true, teachingStart: '2026-12-01' } }, invalid, unexpected);
  assert.equal(invalid.statusCode, 400);
  assert.equal(clear.mock.callCount(), 0);
  assert.equal(save.mock.callCount(), 0);
  find.mock.mockImplementation(async () => null);
  for (const handler of [updateTerm, archiveTerm]) {
    const missing = response();
    await handler({ params: { id }, body: { isActive: true } }, missing, unexpected);
    assert.equal(missing.statusCode, 404);
  }
  assert.equal(session.endSession.mock.callCount(), 3);
});

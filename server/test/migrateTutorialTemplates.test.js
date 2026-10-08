import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import { consolidateTutorialTemplates, migrateTutorialTemplates, TUTORIAL_INDEX } from '../migrateTutorialTemplates.js';
import { emptyDays, flattenTemplate } from '../config/generatedTimetable.js';

const id = () => String(new mongoose.Types.ObjectId());
function documents() {
  const base = { academicTerm: id(), major: id(), semesterNumber: 7, groupNumber: 1, tutorialNumber: 1, plannedStudentCount: 8,
    createdAt: new Date('2026-10-01'), updatedAt: new Date('2026-10-08'), __v: 0 };
  return ['TUTORIAL', 'LAB'].map((componentType, index) => {
    const courseOffering = id();
    const document = { ...base, _id: id(), componentType, offeringIds: [courseOffering], ...emptyDays() };
    document[['saturday', 'sunday'][index]][0].everyWeek = { courseOffering, componentType, room: id(),
      instructor: { userId: id(), name: 'Teacher', instructorType: componentType === 'LAB' ? 'TA Lab' : 'TA Tutorial' } };
    return document;
  });
}

test('legacy tutorial/lab records consolidate under one stable ID without moving or losing meetings', () => {
  const [tutorial, lab] = documents();
  const before = JSON.stringify([tutorial, lab]);
  const [plan] = consolidateTutorialTemplates([lab, tutorial]);
  assert.equal(plan.document._id, tutorial._id);
  assert.deepEqual(plan.removeIds, [lab._id]);
  assert.equal(plan.document.componentType, undefined);
  assert.equal(plan.document.saturday[0].everyWeek, tutorial.saturday[0].everyWeek);
  assert.equal(plan.document.sunday[0].everyWeek, lab.sunday[0].everyWeek);
  assert.deepEqual(plan.document.offeringIds, [...tutorial.offeringIds, ...lab.offeringIds]);
  assert.equal(plan.document.__v, 1);
  assert.deepEqual(flattenTemplate(plan.document).map((entry) => entry.componentType).sort(), ['LAB', 'TUTORIAL']);
  assert.equal(JSON.stringify([tutorial, lab]), before);
  assert.equal(consolidateTutorialTemplates([plan.document])[0].changed, false);

  const other = { ...lab, _id: id(), tutorialNumber: 2 };
  assert.equal(consolidateTutorialTemplates([tutorial, lab, other]).length, 2);
});

test('consolidation preserves publication when any component was already published', () => {
  const [tutorial, lab] = documents();
  tutorial.publicationStatus = 'draft';
  lab.publicationStatus = 'published';
  const [plan] = consolidateTutorialTemplates([tutorial, lab]);
  assert.equal(plan.document.publicationStatus, 'published');
  assert.equal(consolidateTutorialTemplates([plan.document])[0].changed, false);
});

test('migration preflight rejects overlapping or inconsistent records but permits opposite alternating weeks', () => {
  const [tutorial, lab] = documents();
  lab.saturday[0].everyWeek = lab.sunday[0].everyWeek;
  lab.sunday[0].everyWeek = null;
  assert.throws(() => consolidateTutorialTemplates([tutorial, lab]), /Overlapping/);
  tutorial.saturday[0].oddWeeks = tutorial.saturday[0].everyWeek;
  tutorial.saturday[0].everyWeek = null;
  lab.saturday[0].evenWeeks = lab.saturday[0].everyWeek;
  lab.saturday[0].everyWeek = null;
  const [plan] = consolidateTutorialTemplates([tutorial, lab]);
  assert.ok(plan.document.saturday[0].oddWeeks);
  assert.ok(plan.document.saturday[0].evenWeeks);
  lab.plannedStudentCount = 7;
  assert.throws(() => consolidateTutorialTemplates([tutorial, lab]), /different planned student counts/);
  lab.plannedStudentCount = 8;
  lab.monday = [];
  assert.throws(() => consolidateTutorialTemplates([tutorial, lab]), /exactly five/);
});

function fixture(t, originals = documents()) {
  const store = new Map(originals.map((document) => [document._id, document]));
  const indexes = [{ name: 'old_component_index', key: { ...TUTORIAL_INDEX, componentType: 1 }, unique: true },
    { name: 'offering_reference_index', key: { academicTerm: 1, offeringIds: 1 } }];
  const state = { failOnReplace: false };
  const session = {};
  const transaction = async (work) => {
    const before = new Map(store);
    try { return await work(session); }
    catch (error) { store.clear(); for (const entry of before) store.set(...entry); throw error; }
  };
  const collection = {
    find: t.mock.fn((filter, options) => {
      assert.deepEqual(filter, {});
      assert.equal(options.session, session);
      return { toArray: async () => [...store.values()] };
    }),
    deleteMany: t.mock.fn(async ({ _id }, options) => {
      assert.equal(options.session, session);
      let deletedCount = 0;
      for (const key of _id.$in) if (store.delete(key)) deletedCount += 1;
      return { deletedCount };
    }),
    replaceOne: t.mock.fn(async ({ _id }, document, options) => {
      assert.equal(options.session, session);
      if (state.failOnReplace) throw new Error('Simulated migration write failure');
      assert.equal(document._id, _id);
      const matchedCount = store.has(_id) ? 1 : 0;
      if (matchedCount) store.set(_id, document);
      return { matchedCount };
    }),
    createIndex: t.mock.fn(async (key, options) => {
      assert.deepEqual(key, TUTORIAL_INDEX);
      assert.deepEqual(options, { unique: true });
      if (!indexes.some((index) => JSON.stringify(index.key) === JSON.stringify(key))) indexes.push({ name: 'subgroup_index', key, ...options });
    }),
    indexes: async () => [...indexes],
    dropIndex: t.mock.fn(async (name) => { indexes.splice(indexes.findIndex((index) => index.name === name), 1); }),
  };
  return { store, indexes, state, options: { collection, transaction }, collection };
}

test('mocked migration is repeatable and replaces only the legacy component uniqueness index', async (t) => {
  const f = fixture(t);
  const first = await migrateTutorialTemplates(f.options);
  assert.deepEqual(first, { scannedTemplates: 2, subgroupTemplates: 1, updatedTemplates: 1, deletedComponentTemplates: 1 });
  assert.equal(f.store.size, 1);
  assert.deepEqual(f.indexes.map((index) => index.name).sort(), ['offering_reference_index', 'subgroup_index']);
  const before = JSON.stringify([...f.store.values()]);
  assert.deepEqual(await migrateTutorialTemplates(f.options), { scannedTemplates: 1, subgroupTemplates: 1, updatedTemplates: 0, deletedComponentTemplates: 0 });
  assert.equal(JSON.stringify([...f.store.values()]), before);
  assert.equal(f.collection.deleteMany.mock.callCount(), 1);
  assert.equal(f.collection.replaceOne.mock.callCount(), 1);
  assert.equal(f.collection.dropIndex.mock.callCount(), 1);
});

test('failed migration preflight makes no template/index writes, and write failures roll back consolidation', async (t) => {
  const originals = documents();
  originals[1].plannedStudentCount = 7;
  const f = fixture(t, originals);
  const before = JSON.stringify([...f.store.values()]);
  await assert.rejects(migrateTutorialTemplates(f.options), /different planned student counts/);
  assert.equal(f.collection.deleteMany.mock.callCount(), 0);
  assert.equal(f.collection.replaceOne.mock.callCount(), 0);
  assert.equal(f.collection.createIndex.mock.callCount(), 0);
  assert.equal(JSON.stringify([...f.store.values()]), before);
  originals[1].plannedStudentCount = 8;
  const consistent = JSON.stringify([...f.store.values()]);
  f.state.failOnReplace = true;
  await assert.rejects(migrateTutorialTemplates(f.options), /Simulated migration write failure/);
  assert.equal(JSON.stringify([...f.store.values()]), consistent);
  assert.equal(f.collection.createIndex.mock.callCount(), 0);
  assert.equal(f.collection.dropIndex.mock.callCount(), 0);
});

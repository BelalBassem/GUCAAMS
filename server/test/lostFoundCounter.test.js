import test from 'node:test';
import assert from 'node:assert/strict';
import LostFoundCounter from '../models/lostFoundCounterModel.js';
import { LOST_FOUND_BUILDINGS } from '../config/lostFound.js';

// Run with: npm run test:lost-found (database disabled by test/noDatabase.js)
// Lost & Found Hub (Sprint 3): building inventory reference counters. Model methods are mocked with an
// in-memory store that applies $inc atomically per document, as MongoDB does. These tests check our code's
// use of the counter; they cannot prove MongoDB's real concurrency or transaction behaviour.

const INVALID_BUILDINGS = ['E', 'a', 'AB', '', null, undefined, 1];

function fakeCounters(t, initial = {}) {
  const store = new Map(Object.entries(initial));
  const calls = { findOneAndUpdate: [], updateOne: [] };
  t.mock.method(LostFoundCounter, 'findOneAndUpdate', async (filter, update, options) => {
    calls.findOneAndUpdate.push({ filter, update, options });
    const seq = (store.get(filter._id) ?? 0) + update.$inc.seq; // atomic per document in MongoDB
    store.set(filter._id, seq);
    return { _id: filter._id, seq };
  });
  t.mock.method(LostFoundCounter, 'updateOne', async (filter, update, options) => {
    calls.updateOne.push({ filter, update, options });
    if (!store.has(filter._id)) store.set(filter._id, update.$setOnInsert.seq); // $setOnInsert: only on insert
    return { acknowledged: true };
  });
  return { store, calls };
}

const duplicateKeyError = () => Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });

// ---- Model definition

test('one counter document per building, keyed A to D, in the default lostfoundcounters collection', () => {
  assert.equal(LostFoundCounter.modelName, 'LostFoundCounter');
  assert.equal(LostFoundCounter.collection.collectionName, 'lostfoundcounters');
  assert.deepEqual(LostFoundCounter.schema.path('_id').enumValues, LOST_FOUND_BUILDINGS);
  assert.equal(LostFoundCounter.schema.path('seq').options.min, 0);
  assert.equal(LostFoundCounter.schema.options.versionKey, false);
});

test('the model offers no way to reset, decrement or delete a counter', () => {
  assert.equal(typeof LostFoundCounter.nextInventoryReference, 'function');
  assert.equal(typeof LostFoundCounter.ensureCounter, 'function');
  assert.deepEqual(Object.keys(LostFoundCounter.schema.statics).filter((name) => /reset|decrement|delete|remove/i.test(name)), []);
});

// ---- nextInventoryReference

test('nextInventoryReference atomically increments the building counter inside the given session', async (t) => {
  const { calls } = fakeCounters(t);
  const session = { id: 'transaction-session' };
  assert.equal(await LostFoundCounter.nextInventoryReference('A', session), 'A1');
  assert.equal(calls.findOneAndUpdate.length, 1);
  const [{ filter, update, options }] = calls.findOneAndUpdate;
  assert.deepEqual(filter, { _id: 'A' });
  assert.deepEqual(update, { $inc: { seq: 1 } });
  assert.deepEqual(options, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: false, session });
  assert.equal(options.session, session);
});

test('references use the number returned by the database, e.g. B7 after B6', async (t) => {
  fakeCounters(t, { B: 6 });
  assert.equal(await LostFoundCounter.nextInventoryReference('B', null), 'B7');
});

test('each building has its own independent sequence', async (t) => {
  fakeCounters(t);
  const references = [];
  for (const building of ['A', 'A', 'B', 'A', 'B', 'C', 'D', 'D']) {
    references.push(await LostFoundCounter.nextInventoryReference(building));
  }
  assert.deepEqual(references, ['A1', 'A2', 'B1', 'A3', 'B2', 'C1', 'D1', 'D2']);
});

test('concurrent allocations for one building receive distinct, consecutive references', async (t) => {
  fakeCounters(t);
  const references = await Promise.all(Array.from({ length: 25 }, () => LostFoundCounter.nextInventoryReference('C')));
  assert.equal(new Set(references).size, 25);
  assert.deepEqual([...references].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))),
    Array.from({ length: 25 }, (_, index) => `C${index + 1}`));
});

test('counters keep increasing and never restart, so no reference is reused', async (t) => {
  const { store } = fakeCounters(t, { D: 41 });
  assert.equal(await LostFoundCounter.nextInventoryReference('D'), 'D42');
  await LostFoundCounter.ensureCounter('D');
  assert.equal(store.get('D'), 42);
  assert.equal(await LostFoundCounter.nextInventoryReference('D'), 'D43');
});

test('nextInventoryReference rejects unknown buildings without touching the database', async (t) => {
  const { calls } = fakeCounters(t);
  for (const building of INVALID_BUILDINGS) {
    await assert.rejects(LostFoundCounter.nextInventoryReference(building), TypeError, String(building));
  }
  assert.equal(calls.findOneAndUpdate.length, 0);
});

test('a database error while allocating is passed to the caller, so its transaction aborts', async (t) => {
  t.mock.method(LostFoundCounter, 'findOneAndUpdate', async () => { throw new Error('write failed'); });
  await assert.rejects(LostFoundCounter.nextInventoryReference('A', {}), /write failed/);
});

// ---- ensureCounter

test('ensureCounter creates a missing counter at zero outside any transaction', async (t) => {
  const { store, calls } = fakeCounters(t);
  await LostFoundCounter.ensureCounter('A');
  assert.equal(store.get('A'), 0);
  const [{ filter, update, options }] = calls.updateOne;
  assert.deepEqual(filter, { _id: 'A' });
  assert.deepEqual(update, { $setOnInsert: { seq: 0 } });
  assert.deepEqual(options, { upsert: true, setDefaultsOnInsert: false });
  assert.equal('session' in options, false);
});

test('ensureCounter never resets or overwrites an existing counter', async (t) => {
  const { store, calls } = fakeCounters(t, { B: 17 });
  await LostFoundCounter.ensureCounter('B');
  assert.equal(store.get('B'), 17);
  assert.deepEqual(Object.keys(calls.updateOne[0].update), ['$setOnInsert']);
});

test('ensureCounter ignores only the duplicate-key race from a concurrent first registration', async (t) => {
  t.mock.method(LostFoundCounter, 'updateOne', async () => { throw duplicateKeyError(); });
  await assert.doesNotReject(LostFoundCounter.ensureCounter('C'));
});

test('ensureCounter passes on every other error', async (t) => {
  const writeConflict = Object.assign(new Error('WriteConflict'), { code: 112 });
  const errors = [writeConflict, new Error('network down')];
  t.mock.method(LostFoundCounter, 'updateOne', async () => { throw errors.shift(); });
  await assert.rejects(LostFoundCounter.ensureCounter('C'), (error) => error === writeConflict);
  await assert.rejects(LostFoundCounter.ensureCounter('C'), /network down/);
});

test('ensureCounter rejects unknown buildings without touching the database', async (t) => {
  const { calls } = fakeCounters(t);
  for (const building of INVALID_BUILDINGS) {
    await assert.rejects(LostFoundCounter.ensureCounter(building), TypeError, String(building));
  }
  assert.equal(calls.updateOne.length, 0);
});

test('two concurrent first registrations: one creates the counter, both then get distinct references', async (t) => {
  const store = new Map();
  let inserted = false;
  t.mock.method(LostFoundCounter, 'updateOne', async () => {
    if (inserted) throw duplicateKeyError(); // the second insert loses the race
    inserted = true;
    store.set('A', 0);
    return { acknowledged: true };
  });
  t.mock.method(LostFoundCounter, 'findOneAndUpdate', async (filter, update) => {
    const seq = store.get(filter._id) + update.$inc.seq;
    store.set(filter._id, seq);
    return { _id: filter._id, seq };
  });
  const register = async () => {
    await LostFoundCounter.ensureCounter('A');
    return LostFoundCounter.nextInventoryReference('A', {});
  };
  const references = await Promise.all([register(), register()]);
  assert.deepEqual([...references].sort(), ['A1', 'A2']);
});

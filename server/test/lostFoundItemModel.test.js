import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import LostItem, { CLAIM_FIELDS } from '../models/lostItemModel.js';
import { retentionDeadline } from '../config/lostFound.js';

// Run with: npm run test:lost-found (database disabled by test/noDatabase.js)
// Lost & Found Hub (Sprint 3): the LostItem model. Documents are validated in memory with validate(); query-update
// guards are exercised on real Mongoose queries whose collection methods are stubbed, so nothing is written.

const oid = () => new mongoose.Types.ObjectId();
const STAFF = oid();
const RECEIVED = new Date('2026-12-06T09:30:00.000Z');

const fields = (overrides = {}) => ({
  name: 'Black backpack',
  category: 'BAGS',
  description: 'Black backpack with a laptop sleeve',
  roomBuilding: 'B',
  inventoryReference: 'B7',
  registeredBy: STAFF,
  dateReceived: RECEIVED,
  ...overrides,
});
const claimant = () => ({
  claimedBy: oid(), claimedStudentId: '61-2436', collectedAt: new Date('2026-12-08T10:00:00.000Z'),
  handedOverBy: STAFF, acceptedClaim: oid(),
});
const claimedFields = (overrides = {}) => fields({ status: 'CLAIMED', ...claimant(), ...overrides });

async function errorsOf(document) {
  try {
    await document.validate();
    return {};
  } catch (error) {
    assert.equal(error.name, 'ValidationError');
    return error.errors;
  }
}
const errorPaths = async (values) => Object.keys(await errorsOf(new LostItem(values))).sort();
// A saved item loaded from the database (not new)
const stored = (values) => LostItem.hydrate({ _id: oid(), ...values, retainUntil: values.retainUntil ?? retentionDeadline(values.dateReceived) });

// Stand-in for MongoDB: Mongoose sends every query update to LostItem.collection, so these stubs mark the exact
// point where a write would leave the application. They record the call and throw instead of writing.
class DatabaseReached extends Error {
  constructor(method) {
    super(`database reached through ${method}`);
    this.name = 'DatabaseReached';
  }
}
const COLLECTION_UPDATES = ['updateOne', 'updateMany', 'findOneAndUpdate'];

// Call once per test. takeCalls() returns the calls recorded since it was last called, and clears them.
// t.mock restores the original collection methods when the test ends.
function stubDatabase(t) {
  const calls = [];
  for (const method of COLLECTION_UPDATES) {
    t.mock.method(LostItem.collection, method, async (...args) => {
      calls.push({ method, filter: args[0], update: args[1] });
      throw new DatabaseReached(method);
    });
  }
  return { takeCalls: () => calls.splice(0, calls.length) };
}

// An allowed update passes the guard and arrives, unchanged, at exactly the expected collection method once
async function passesGuard(db, makeQuery, method) {
  db.takeCalls(); // start this assertion from an empty record
  await assert.rejects(makeQuery(), (error) => error instanceof DatabaseReached && error.message === `database reached through ${method}`);
  const calls = db.takeCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, method);
  return calls[0];
}

// A refused update stops at the guard with the expected reason and never reaches any collection method
async function rejectedByGuard(db, makeQuery, reason) {
  db.takeCalls();
  await assert.rejects(makeQuery(), (error) => error.name === 'LostItemInvariantError' && reason.test(error.message));
  assert.deepEqual(db.takeCalls(), []);
}

const GUARD_TEST = { timeout: 2000 }; // a hang fails the test instead of stalling the run

// ---- Model definition and indexes

test('LostItem uses the default lostitems collection', () => {
  assert.equal(LostItem.modelName, 'LostItem');
  assert.equal(LostItem.collection.collectionName, 'lostitems');
  assert.deepEqual(CLAIM_FIELDS, ['claimedBy', 'claimedStudentId', 'collectedAt', 'handedOverBy', 'acceptedClaim']);
});

test('inventory references are unique', () => {
  const index = LostItem.schema.indexes().find(([keys]) => keys.inventoryReference === 1);
  assert.ok(index);
  assert.deepEqual(index[0], { inventoryReference: 1 });
  assert.equal(index[1].unique, true);
});

test('a TTL index on retainUntil removes items, FOUND or CLAIMED, at their deadline', () => {
  const ttl = LostItem.schema.indexes().filter(([, options]) => options.expireAfterSeconds !== undefined);
  assert.equal(ttl.length, 1);
  assert.deepEqual(ttl[0][0], { retainUntil: 1 });
  assert.equal(ttl[0][1].expireAfterSeconds, 0);
  assert.equal(ttl[0][1].partialFilterExpression, undefined); // applies to every status
});

test('indexes support the student listing and the staff inventory', () => {
  const keys = LostItem.schema.indexes().map(([indexFields]) => JSON.stringify(indexFields));
  assert.ok(keys.includes(JSON.stringify({ status: 1, roomBuilding: 1, retainUntil: 1 })));
  assert.ok(keys.includes(JSON.stringify({ roomBuilding: 1, dateReceived: -1 })));
});

// ---- Required fields, defaults and limits

test('a complete FOUND item is valid and gets the documented defaults', async () => {
  const item = new LostItem(fields());
  assert.deepEqual(await errorsOf(item), {});
  assert.equal(item.status, 'FOUND');
  assert.equal(item.foundBuilding, null);
  assert.equal(item.dateFound, null);
  assert.equal(item.locationDetails, null);
  assert.equal(item.academicTerm, null);
  assert.equal(item.termName, null);
  assert.equal(item.academicYear, null);
  for (const field of CLAIM_FIELDS) assert.equal(item[field], undefined, field);
});

test('name, category, description, room building, reference and registering staff are required', async () => {
  const missing = fields();
  for (const field of ['name', 'category', 'description', 'roomBuilding', 'inventoryReference', 'registeredBy']) delete missing[field];
  assert.deepEqual(await errorPaths(missing), ['category', 'description', 'inventoryReference', 'name', 'registeredBy', 'roomBuilding']);
});

test('names and descriptions made only of spaces are rejected', async () => {
  assert.deepEqual(await errorPaths(fields({ name: '   ', description: '  ' })), ['description', 'name']);
});

test('text fields have length limits', async () => {
  assert.deepEqual(await errorPaths(fields({ name: 'n'.repeat(100), description: 'd'.repeat(1000), locationDetails: 'l'.repeat(300) })), []);
  assert.deepEqual(await errorPaths(fields({ name: 'n'.repeat(101), description: 'd'.repeat(1001), locationDetails: 'l'.repeat(301) })),
    ['description', 'locationDetails', 'name']);
});

test('category, buildings and status only accept agreed values', async () => {
  // Room 'E' also makes the default reference 'B7' invalid, since a reference must belong to its own room
  assert.deepEqual(await errorPaths(fields({ category: 'FOOD', roomBuilding: 'E', foundBuilding: 'E', status: 'EXPIRED' })),
    ['category', 'foundBuilding', 'inventoryReference', 'roomBuilding', 'status']);
  assert.deepEqual(await errorPaths(fields({ foundBuilding: 'A' })), []);
  assert.deepEqual(await errorPaths(fields({ foundBuilding: null })), []);
});

// ---- dateReceived, five-year retention and dateFound

test('dateReceived is set automatically when not given', async () => {
  const before = Date.now();
  const values = fields();
  delete values.dateReceived;
  const item = new LostItem(values);
  assert.deepEqual(await errorsOf(item), {});
  assert.ok(item.dateReceived instanceof Date);
  assert.ok(item.dateReceived.getTime() >= before && item.dateReceived.getTime() <= Date.now());
  assert.equal(item.retainUntil.getTime(), retentionDeadline(item.dateReceived).getTime());
});

test('a new item is retained for exactly five calendar years from dateReceived', async () => {
  const item = new LostItem(fields());
  await item.validate();
  assert.equal(item.retainUntil.toISOString(), '2031-12-06T09:30:00.000Z');
});

test('a supplied retainUntil is replaced by the deadline derived from dateReceived', async () => {
  const item = new LostItem(fields({ retainUntil: new Date('2099-01-01T00:00:00.000Z') }));
  await item.validate();
  assert.equal(item.retainUntil.toISOString(), '2031-12-06T09:30:00.000Z');
});

test('an item received on 29 February is retained until 1 March five years later', async () => {
  const item = new LostItem(fields({ dateReceived: new Date('2028-02-29T12:00:00.000Z') }));
  await item.validate();
  assert.equal(item.retainUntil.toISOString(), '2033-03-01T12:00:00.000Z');
});

test('a stored item whose retainUntil does not match dateReceived is invalid', async () => {
  const item = stored(fields({ retainUntil: new Date('2040-01-01T00:00:00.000Z') }));
  assert.deepEqual(Object.keys(await errorsOf(item)), ['retainUntil']);
});

test('dateFound is optional and must be a real date no later than the Cairo day the item was received', async () => {
  assert.deepEqual(await errorPaths(fields({ dateFound: null })), []);
  assert.deepEqual(await errorPaths(fields({ dateFound: '2026-12-01' })), []);
  assert.deepEqual(await errorPaths(fields({ dateFound: '2026-12-06' })), []);
  for (const dateFound of ['2026-12-07', '06/12/2026', '2027-02-29', '2026-12-6']) {
    assert.deepEqual(await errorPaths(fields({ dateFound })), ['dateFound'], dateFound);
  }
});

test('dateFound is compared with the Cairo calendar day of dateReceived', async () => {
  // 22:30 UTC on 6 December is 00:30 on 7 December in Cairo
  assert.deepEqual(await errorPaths(fields({ dateReceived: new Date('2026-12-06T22:30:00.000Z'), dateFound: '2026-12-07' })), []);
});

// ---- Inventory references

test('inventory references are a building letter and a number without leading zeros', async () => {
  for (const reference of ['B1', 'B7', 'B12345']) assert.deepEqual(await errorPaths(fields({ inventoryReference: reference })), [], reference);
  for (const reference of ['B0', 'B07', 'b7', 'B', '7', 'BB7', 'B7 ']) {
    assert.deepEqual(await errorPaths(fields({ inventoryReference: reference })), ['inventoryReference'], reference);
  }
});

test('an inventory reference must belong to the item\'s own room building', async () => {
  assert.deepEqual(await errorPaths(fields({ roomBuilding: 'A', inventoryReference: 'B7' })), ['inventoryReference']);
});

// ---- Claimed-state invariant on document saves

test('a CLAIMED item with every claimant field is valid', async () => {
  assert.deepEqual(await errorPaths(claimedFields()), []);
});

test('a CLAIMED item must record every claimant field, including the claiming student ID', async () => {
  for (const field of CLAIM_FIELDS) {
    const values = claimedFields();
    delete values[field];
    assert.deepEqual(await errorPaths(values), [field], field);
  }
});

test('a FOUND item cannot carry any claimant field', async () => {
  const values = claimant();
  for (const field of CLAIM_FIELDS) {
    assert.deepEqual(await errorPaths(fields({ [field]: values[field] })), [field], field);
  }
});

test('the claiming student ID uses the User model format', async () => {
  for (const id of ['61-2436', '64-12345']) assert.deepEqual(await errorPaths(claimedFields({ claimedStudentId: id })), [], id);
  for (const id of ['612436', '6-1234', '61-123', '61-123456', 'ab-1234']) {
    assert.deepEqual(await errorPaths(claimedFields({ claimedStudentId: id })), ['claimedStudentId'], id);
  }
});

test('received date, deadline, room, reference and registering staff cannot change after saving', () => {
  const item = stored(fields());
  item.dateReceived = new Date('2020-01-01T00:00:00.000Z');
  item.retainUntil = new Date('2099-01-01T00:00:00.000Z');
  item.roomBuilding = 'A';
  item.inventoryReference = 'A1';
  item.registeredBy = oid();
  assert.equal(item.dateReceived.toISOString(), RECEIVED.toISOString());
  assert.equal(item.retainUntil.toISOString(), '2031-12-06T09:30:00.000Z');
  assert.equal(item.roomBuilding, 'B');
  assert.equal(item.inventoryReference, 'B7');
  assert.equal(String(item.registeredBy), String(STAFF));
});

// ---- Claimed-state invariant on query updates (which skip document validation)

test('the single valid claiming update passes the guard and reaches the database intact', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  const call = await passesGuard(db, () => LostItem.updateOne({ _id: oid(), status: 'FOUND' }, { $set: { status: 'CLAIMED', ...claimant() } }), 'updateOne');
  assert.equal(call.update.$set.status, 'CLAIMED');
  assert.equal(call.update.$set.claimedStudentId, '61-2436');
  for (const field of CLAIM_FIELDS) assert.ok(call.update.$set[field] != null, field);
});

test('the valid claiming update also passes through updateMany and findOneAndUpdate', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  await passesGuard(db, () => LostItem.updateMany({ status: 'FOUND' }, { $set: { status: 'CLAIMED', ...claimant() } }), 'updateMany');
  await passesGuard(db, () => LostItem.findOneAndUpdate({ _id: oid(), status: 'FOUND' }, { $set: { status: 'CLAIMED', ...claimant() } }), 'findOneAndUpdate');
});

test('unrelated updates pass the guard', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  const call = await passesGuard(db, () => LostItem.updateOne({ _id: oid() }, { $set: { description: 'Updated description' } }), 'updateOne');
  assert.equal(call.update.$set.description, 'Updated description');
});

test('claiming without every claimant field is rejected, whatever the update method', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  const { claimedStudentId, ...withoutStudentId } = claimant();
  assert.ok(claimedStudentId);
  const update = { $set: { status: 'CLAIMED', ...withoutStudentId } };
  const reason = /every claimant field/;
  await rejectedByGuard(db, () => LostItem.updateOne({ _id: oid() }, update), reason);
  await rejectedByGuard(db, () => LostItem.updateMany({}, update), reason);
  await rejectedByGuard(db, () => LostItem.findOneAndUpdate({ _id: oid() }, update), reason);
  await rejectedByGuard(db, () => LostItem.updateOne({ _id: oid() }, { status: 'CLAIMED' }), reason); // top-level fields count as $set
});

test('claimant fields cannot be written without claiming the item', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  await rejectedByGuard(db, () => LostItem.updateOne({ _id: oid() }, { $set: { claimedStudentId: '61-2436' } }), /only when the item is claimed/);
});

test('an item can only move to CLAIMED, never back to FOUND or to another status', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  await rejectedByGuard(db, () => LostItem.updateOne({ _id: oid() }, { $set: { status: 'FOUND' } }), /only change status to CLAIMED/);
  await rejectedByGuard(db, () => LostItem.updateOne({ _id: oid() }, { $set: { status: 'EXPIRED' } }), /only change status to CLAIMED/);
});

test('claimant fields and status cannot be removed', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  await rejectedByGuard(db, () => LostItem.updateOne({ _id: oid() }, { $unset: { claimedStudentId: '' } }), /cannot be removed/);
  await rejectedByGuard(db, () => LostItem.updateOne({ _id: oid() }, { $unset: { status: '' } }), /cannot be removed/);
});

test('pipeline updates are refused', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  // Mongoose itself refuses pipeline updates unless updatePipeline is set...
  assert.throws(() => LostItem.updateOne({ _id: oid() }, [{ $set: { status: 'CLAIMED' } }]), /updatePipeline/);
  assert.deepEqual(db.takeCalls(), []);
  // ...and the guard still refuses them when it is set
  await rejectedByGuard(db, () => LostItem.updateOne({ _id: oid() }, [{ $set: { status: 'CLAIMED' } }], { updatePipeline: true }), /cannot use pipelines/);
});

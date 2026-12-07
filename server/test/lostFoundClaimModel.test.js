import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import LostItemClaim from '../models/lostItemClaimModel.js';

// Run with: npm run test:lost-found (database disabled by test/noDatabase.js)
// Lost & Found Hub (Sprint 3): the LostItemClaim model. Documents are validated in memory; query-update guards
// are exercised on real Mongoose queries whose collection methods are stubbed, so nothing is written.

const oid = () => new mongoose.Types.ObjectId();
const STAFF = oid();
const DEADLINE = new Date('2031-12-06T09:30:00.000Z');

const pending = (overrides = {}) => ({
  item: oid(), student: oid(), studentId: '61-2436', building: 'B', retainUntil: DEADLINE, ...overrides,
});
const decision = (overrides = {}) => ({
  resolution: 'STAFF_DECISION', decidedBy: STAFF, decidedAt: new Date('2026-12-08T10:00:00.000Z'), ...overrides,
});
const DECISION_FIELDS = ['resolution', 'decidedBy', 'decidedAt'];

async function errorsOf(document) {
  try {
    await document.validate();
    return {};
  } catch (error) {
    assert.equal(error.name, 'ValidationError');
    return error.errors;
  }
}
const errorPaths = async (values) => Object.keys(await errorsOf(new LostItemClaim(values))).sort();

class DatabaseReached extends Error {
  constructor(method) {
    super(`database reached through ${method}`);
    this.name = 'DatabaseReached';
  }
}
// Call once per test; takeCalls() returns and clears the calls recorded so far. t.mock restores the methods afterwards.
function stubDatabase(t) {
  const calls = [];
  for (const method of ['updateOne', 'updateMany', 'findOneAndUpdate']) {
    t.mock.method(LostItemClaim.collection, method, async (...args) => {
      calls.push({ method, filter: args[0], update: args[1] });
      throw new DatabaseReached(method);
    });
  }
  return { takeCalls: () => calls.splice(0, calls.length) };
}
async function passesGuard(db, makeQuery, method) {
  db.takeCalls();
  await assert.rejects(makeQuery(), (error) => error instanceof DatabaseReached && error.message === `database reached through ${method}`);
  const calls = db.takeCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, method);
  return calls[0];
}
async function rejectedByGuard(db, makeQuery, reason) {
  db.takeCalls();
  await assert.rejects(makeQuery(), (error) => error.name === 'LostItemClaimInvariantError' && reason.test(error.message));
  assert.deepEqual(db.takeCalls(), []);
}
const GUARD_TEST = { timeout: 2000 };

// ---- Model definition and indexes

test('LostItemClaim uses the default lostitemclaims collection', () => {
  assert.equal(LostItemClaim.modelName, 'LostItemClaim');
  assert.equal(LostItemClaim.collection.collectionName, 'lostitemclaims');
});

test('a student can have only one PENDING claim per item, so resubmission after rejection stays possible', () => {
  const index = LostItemClaim.schema.indexes().find(([, options]) => options.name === 'one_pending_claim_per_student_item');
  assert.ok(index);
  assert.deepEqual(index[0], { item: 1, student: 1 });
  assert.equal(index[1].unique, true);
  assert.deepEqual(index[1].partialFilterExpression, { status: 'PENDING' });
});

test('a TTL index removes every claim at its retainUntil, whatever its status', () => {
  const ttl = LostItemClaim.schema.indexes().filter(([, options]) => options.expireAfterSeconds !== undefined);
  assert.equal(ttl.length, 1);
  assert.deepEqual(ttl[0][0], { retainUntil: 1 });
  assert.equal(ttl[0][1].expireAfterSeconds, 0);
  assert.equal(ttl[0][1].partialFilterExpression, undefined);
});

test('indexes support staff queues, my claims and per-item lookups', () => {
  const keys = LostItemClaim.schema.indexes().map(([indexFields]) => JSON.stringify(indexFields));
  for (const expected of [{ building: 1, status: 1, createdAt: -1 }, { student: 1, createdAt: -1 }, { item: 1, status: 1 }]) {
    assert.ok(keys.includes(JSON.stringify(expected)), JSON.stringify(expected));
  }
});

// ---- Documents

test('a new claim is PENDING with no decision recorded', async () => {
  const claim = new LostItemClaim(pending());
  assert.deepEqual(await errorsOf(claim), {});
  assert.equal(claim.status, 'PENDING');
  for (const field of [...DECISION_FIELDS, 'decisionNote']) assert.equal(claim[field], null, field);
});

test('item, student, student ID, building and retainUntil are required', async () => {
  assert.deepEqual(await errorPaths({}), ['building', 'item', 'retainUntil', 'student', 'studentId']);
});

test('student ID, building and status only accept valid values', async () => {
  assert.deepEqual(await errorPaths(pending({ studentId: '612436', building: 'E' })), ['building', 'studentId']);
  assert.ok((await errorPaths(pending({ status: 'EXPIRED' }))).includes('status'));
  assert.deepEqual(await errorPaths(pending({ studentId: '64-12345' })), []);
});

test('a PENDING claim cannot carry any decision field or note', async () => {
  const values = { ...decision(), decisionNote: 'note' };
  for (const field of [...DECISION_FIELDS, 'decisionNote']) {
    assert.deepEqual(await errorPaths(pending({ [field]: values[field] })), [field], field);
  }
});

test('accepted and rejected claims with a complete decision are valid', async () => {
  assert.deepEqual(await errorPaths(pending({ status: 'ACCEPTED', ...decision() })), []);
  assert.deepEqual(await errorPaths(pending({ status: 'REJECTED', ...decision(), decisionNote: 'Description did not match' })), []);
  assert.deepEqual(await errorPaths(pending({ status: 'REJECTED', ...decision({ resolution: 'ITEM_CLAIMED_BY_ANOTHER' }) })), []);
});

test('a decided claim must record resolution, deciding staff and decision time', async () => {
  for (const status of ['ACCEPTED', 'REJECTED']) {
    for (const field of DECISION_FIELDS) {
      const values = pending({ status, ...decision() });
      delete values[field];
      assert.deepEqual(await errorPaths(values), [field], `${status} ${field}`);
    }
  }
});

test('an accepted claim is always a staff decision', async () => {
  assert.deepEqual(await errorPaths(pending({ status: 'ACCEPTED', ...decision({ resolution: 'ITEM_CLAIMED_BY_ANOTHER' }) })), ['resolution']);
});

test('decision notes are trimmed and at most 500 characters', async () => {
  const claim = new LostItemClaim(pending({ status: 'REJECTED', ...decision(), decisionNote: '  Wrong colour  ' }));
  assert.deepEqual(await errorsOf(claim), {});
  assert.equal(claim.decisionNote, 'Wrong colour');
  assert.deepEqual(await errorPaths(pending({ status: 'REJECTED', ...decision(), decisionNote: 'n'.repeat(501) })), ['decisionNote']);
});

test('item, student, student ID, building and retainUntil cannot change after saving', () => {
  const values = pending();
  const claim = LostItemClaim.hydrate({ _id: oid(), ...values, status: 'PENDING' });
  claim.item = oid();
  claim.student = oid();
  claim.studentId = '99-9999';
  claim.building = 'A';
  claim.retainUntil = new Date('2099-01-01T00:00:00.000Z');
  assert.equal(String(claim.item), String(values.item));
  assert.equal(String(claim.student), String(values.student));
  assert.equal(claim.studentId, '61-2436');
  assert.equal(claim.building, 'B');
  assert.equal(claim.retainUntil.toISOString(), DEADLINE.toISOString());
});

// ---- Query updates (which skip document validation)

test('accepting a claim with its full decision passes the guard and reaches the database intact', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  const call = await passesGuard(db, () => LostItemClaim.updateOne({ _id: oid(), status: 'PENDING' },
    { $set: { status: 'ACCEPTED', ...decision(), decisionNote: 'Handed over' } }), 'updateOne');
  assert.equal(call.update.$set.status, 'ACCEPTED');
  for (const field of DECISION_FIELDS) assert.ok(call.update.$set[field] != null, field);
});

test('rejecting the other pending claims passes through updateMany and findOneAndUpdate', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  await passesGuard(db, () => LostItemClaim.updateMany({ item: oid(), status: 'PENDING' },
    { $set: { status: 'REJECTED', ...decision({ resolution: 'ITEM_CLAIMED_BY_ANOTHER' }) } }), 'updateMany');
  await passesGuard(db, () => LostItemClaim.findOneAndUpdate({ _id: oid(), status: 'PENDING' },
    { $set: { status: 'REJECTED', ...decision() } }), 'findOneAndUpdate');
});

test('a decision missing resolution, deciding staff or time is rejected, whatever the update method', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  const reason = /resolution, decidedBy and decidedAt together/;
  for (const field of DECISION_FIELDS) {
    const partial = decision();
    delete partial[field];
    await rejectedByGuard(db, () => LostItemClaim.updateOne({ _id: oid() }, { $set: { status: 'REJECTED', ...partial } }), reason);
    await rejectedByGuard(db, () => LostItemClaim.updateMany({}, { $set: { status: 'REJECTED', ...partial } }), reason);
    await rejectedByGuard(db, () => LostItemClaim.findOneAndUpdate({ _id: oid() }, { $set: { status: 'ACCEPTED', ...partial } }), reason);
  }
});

test('accepting through any resolution other than a staff decision is rejected', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  await rejectedByGuard(db, () => LostItemClaim.updateOne({ _id: oid() },
    { $set: { status: 'ACCEPTED', ...decision({ resolution: 'ITEM_CLAIMED_BY_ANOTHER' }) } }), /always a staff decision/);
});

test('a claim can never be moved back to PENDING or to another status', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  await rejectedByGuard(db, () => LostItemClaim.updateOne({ _id: oid() }, { $set: { status: 'PENDING', ...decision() } }), /only change to ACCEPTED or REJECTED/);
  await rejectedByGuard(db, () => LostItemClaim.updateOne({ _id: oid() }, { $set: { status: 'EXPIRED', ...decision() } }), /only change to ACCEPTED or REJECTED/);
});

test('decision fields and notes cannot be changed without the decision itself', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  for (const update of [{ decisionNote: 'changed later' }, { decidedBy: oid() }, { resolution: 'STAFF_DECISION' }]) {
    await rejectedByGuard(db, () => LostItemClaim.updateOne({ _id: oid() }, { $set: update }), /change only with the decision/);
  }
});

test('decision fields and status cannot be removed', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  for (const field of [...DECISION_FIELDS, 'decisionNote', 'status']) {
    await rejectedByGuard(db, () => LostItemClaim.updateOne({ _id: oid() }, { $unset: { [field]: '' } }), /cannot be removed/);
  }
});

test('pipeline updates are refused by Mongoose and by the guard', GUARD_TEST, async (t) => {
  const db = stubDatabase(t);
  assert.throws(() => LostItemClaim.updateOne({ _id: oid() }, [{ $set: { status: 'ACCEPTED' } }]), /updatePipeline/);
  assert.deepEqual(db.takeCalls(), []);
  await rejectedByGuard(db, () => LostItemClaim.updateOne({ _id: oid() }, [{ $set: { status: 'ACCEPTED' } }], { updatePipeline: true }), /cannot use pipelines/);
});

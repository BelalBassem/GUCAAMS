import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import Course from '../models/courseModel.js';
import { archiveCourse } from '../controllers/courseController.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import CourseOffering from '../models/courseOfferingModel.js';

function response() {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    end() { this.ended = true; return this; },
  };
}
const unexpected = (error) => { throw error; };
function mockSession(t) {
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => {});
  t.mock.method(CourseOffering, 'find', () => ({ select() { return this; }, session: async () => [] }));
  const session = {
    withTransaction: t.mock.fn(async (work, options) => {
      assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
      return work();
    }),
    endSession: t.mock.fn(async () => {}),
  };
  t.mock.method(mongoose, 'startSession', async () => session);
  return session;
}

test('archive removes only the deleted course from all prerequisite arrays in one transaction', async (t) => {
  const session = mockSession(t);
  const id = new mongoose.Types.ObjectId();
  const otherId = new mongoose.Types.ObjectId();
  const operations = [];
  const course = { _id: id, isArchived: false, prerequisites: [otherId] };
  course.save = async (options) => {
    assert.equal(options.session, session);
    assert.equal(course.isArchived, true);
    operations.push('archive');
  };
  const catalogue = [course,
    { isArchived: false, prerequisites: [id, otherId] },
    { isArchived: true, prerequisites: [id] },
    { isArchived: false, prerequisites: [otherId] },
  ];
  t.mock.method(Course, 'findOne', async (filter, projection, options) => {
    assert.deepEqual(filter, { _id: String(id), isArchived: false });
    assert.equal(options.session, session);
    return course;
  });
  t.mock.method(Course, 'updateMany', async (filter, update, options) => {
    if (filter.corequisites) {
      assert.deepEqual(filter, { corequisites: id });
      assert.deepEqual(update, { $pull: { corequisites: id } });
      assert.equal(options.session, session);
      operations.push('cleanup-corequisites');
      return;
    }
    assert.deepEqual(filter, { prerequisites: id });
    assert.deepEqual(update, { $pull: { prerequisites: id } });
    assert.equal(options.session, session);
    operations.push('cleanup');
    for (const entry of catalogue) entry.prerequisites = entry.prerequisites.filter((ref) => !ref.equals(id));
  });
  const res = response();
  await archiveCourse({ params: { id: String(id) } }, res, unexpected);
  assert.equal(res.statusCode, 204);
  assert.equal(course.isArchived, true);
  assert.deepEqual(operations, ['archive', 'cleanup', 'cleanup-corequisites']);
  assert.deepEqual(catalogue.map((entry) => entry.prerequisites), [[otherId], [otherId], [], [otherId]]);
  assert.equal(session.withTransaction.mock.callCount(), 1);
  assert.equal(session.endSession.mock.callCount(), 1);
});

test('invalid and missing courses return errors without prerequisite writes', async (t) => {
  const session = mockSession(t);
  t.mock.method(Course, 'findOne', async () => null);
  const cleanup = t.mock.method(Course, 'updateMany', async () => {});
  const invalid = response();
  await archiveCourse({ params: { id: 'bad-id' } }, invalid, unexpected);
  assert.equal(invalid.statusCode, 400);
  assert.equal(session.withTransaction.mock.callCount(), 0);
  const missing = response();
  await archiveCourse({ params: { id: String(new mongoose.Types.ObjectId()) } }, missing, unexpected);
  assert.equal(missing.statusCode, 404);
  assert.equal(cleanup.mock.callCount(), 0);
  assert.equal(session.endSession.mock.callCount(), 1);
});

test('cleanup failure aborts the transaction and never responds with success', async (t) => {
  const session = mockSession(t);
  const id = new mongoose.Types.ObjectId();
  const course = { _id: id, isArchived: false, save: async () => {} };
  const failure = new Error('cleanup failed');
  t.mock.method(Course, 'findOne', async () => course);
  t.mock.method(Course, 'updateMany', async () => { throw failure; });
  const res = response();
  let forwarded;
  await archiveCourse({ params: { id: String(id) } }, res, (error) => { forwarded = error; });
  assert.equal(forwarded, failure);
  assert.equal(res.ended, undefined);
  assert.equal(session.endSession.mock.callCount(), 1);
  assert.equal(session.withTransaction.mock.calls[0].result instanceof Promise, true);
  await assert.rejects(session.withTransaction.mock.calls[0].result, /cleanup failed/);
});

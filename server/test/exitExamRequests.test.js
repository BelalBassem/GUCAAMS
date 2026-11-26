import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import exitExamRoutes from '../routes/exitExamRoutes.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import { remainingFailedCourses, exitExamBlocker } from '../config/exitExamEligibility.js';

// Run with: node --import ./test/noDatabase.js --test test/exitExamRequests.test.js
const SECRET = 'exit-exam-isolated-test-secret';
const id = (n) => String(n).padStart(24, 'e');
const ADVISOR = id(1);
const OTHER_ADVISOR = id(2);
const COORDINATOR = id(3);
const STUDENT = id(4);
const NORMAL_STUDENT = id(5);
const MAJOR = id(6);
const REQUEST = id(7);
const course = (n, extra = {}) => ({ _id: id(100 + n), code: `CSEN ${n}`, name: `Course ${n}`, courseType: 'CORE', isArchived: false, ...extra });
const record = (courseDoc, status, grade) => ({ course: courseDoc._id, status, grade });

test('remaining failed courses are failed curriculum courses not passed since', () => {
  const [failed, retaken, repeating, passed, elective, archived, never] = [1, 2, 3, 4, 5, 6, 7].map((n) => course(n));
  elective.courseType = 'ELECTIVE';
  archived.isArchived = true;
  const records = [
    record(failed, 'completed', 'F'), record(failed, 'completed', 'FA'),
    record(retaken, 'completed', 'F'), record(retaken, 'completed', 'C'),
    record(repeating, 'completed', 'FX'), record(repeating, 'in-progress', undefined),
    record(passed, 'completed', 'B'),
    record(elective, 'completed', 'F'), record(archived, 'completed', 'F'),
  ];
  assert.deepEqual(remainingFailedCourses([never, repeating, archived, elective, passed, retaken, failed], records), [
    { id: failed._id, code: 'CSEN 1', name: 'Course 1', failedAttempts: 2, isBeingRepeated: false },
    { id: repeating._id, code: 'CSEN 3', name: 'Course 3', failedAttempts: 1, isBeingRepeated: true },
  ]);
});

test('an exit exam needs exactly one remaining failed course that is not being repeated', () => {
  const one = { id: id(101), code: 'CSEN 1', isBeingRepeated: false };
  assert.equal(exitExamBlocker([]), 'The student has no remaining failed course');
  assert.match(exitExamBlocker([one, { ...one, id: id(102) }]), /exactly one .* has 2/);
  assert.equal(exitExamBlocker([one]), null);
  assert.equal(exitExamBlocker([one], id(101)), null);
  assert.match(exitExamBlocker([one], id(102)), /only remaining failed course/);
  assert.match(exitExamBlocker([{ ...one, isBeingRepeated: true }]), /being repeated/);
});

// A chainable, awaitable stand-in for a Mongoose query
function query(result) {
  const chain = { select: () => chain, sort: () => chain, populate: () => chain, distinct: async () => result,
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject) };
  return chain;
}

function setup(t) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const forbidden = () => { throw new Error('Database access is forbidden in exit-exam tests'); };
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);

  const courses = [course(1), course(2)];
  const state = {
    users: {
      [ADVISOR]: { _id: ADVISOR, role: 'advisor', fullName: 'Advisor', email: 'advisor@guc.edu.eg' },
      [OTHER_ADVISOR]: { _id: OTHER_ADVISOR, role: 'advisor' },
      [COORDINATOR]: { _id: COORDINATOR, role: 'coordinator' },
      [STUDENT]: { _id: STUDENT, role: 'advising_student', major: MAJOR, assignedAdvisor: ADVISOR,
        fullName: 'Student', email: 'student@student.guc.edu.eg', studentId: '55-1234' },
      [NORMAL_STUDENT]: { _id: NORMAL_STUDENT, role: 'normal_student', major: MAJOR },
    },
    courses,
    records: [record(courses[0], 'completed', 'F'), record(courses[1], 'completed', 'A')],
    openRequest: null,
    requests: [],
    created: [], updates: [], finds: [],
  };
  for (const user of Object.values(state.users)) Object.assign(user, { isActive: true, tokenVersion: 0 });

  t.mock.method(User, 'findById', (userId) => query(state.users[String(userId)] ?? null));
  t.mock.method(User, 'find', (filter) => {
    state.finds.push(filter);
    return query(Object.values(state.users).filter((user) => user.role === filter.role
      && String(user.assignedAdvisor) === String(filter.assignedAdvisor)).map((user) => user._id));
  });
  t.mock.method(Course, 'find', (filter) => {
    assert.deepEqual(filter, { majors: MAJOR });
    return query(state.courses);
  });
  t.mock.method(AcademicRecord, 'find', (filter) => {
    assert.equal(filter.student, STUDENT);
    return query(state.records);
  });
  t.mock.method(ExitExamRequest, 'findOne', (filter) => {
    assert.deepEqual(filter, { student: STUDENT, status: { $in: ['PENDING', 'APPROVED'] } });
    return query(state.openRequest);
  });
  t.mock.method(ExitExamRequest, 'create', async (doc) => {
    state.created.push(doc);
    return { _id: REQUEST, ...doc, status: 'PENDING', populate: async () => {} };
  });
  t.mock.method(ExitExamRequest, 'find', (filter) => {
    state.finds.push(filter);
    return query(state.requests);
  });
  t.mock.method(ExitExamRequest, 'findById', () => query(state.requests[0] ?? null));
  t.mock.method(ExitExamRequest, 'findOneAndUpdate', (filter, update) => {
    state.updates.push({ filter, update });
    const pending = state.requests.find((row) => row._id === filter._id && row.status === filter.status);
    return query(pending ? { ...pending, ...update.$set } : null);
  });
  t.mock.method(ExitExamRequest, 'exists', async (filter) => state.requests.some((row) => (filter._id
    ? row._id === filter._id
    : String(row.student) === String(filter.student) && String(row.course) === String(filter.course) && row.status === filter.status)));

  const app = express();
  app.use(express.json());
  app.use('/api/exit-exam-requests', exitExamRoutes);
  app.use((err, req, res, next) => res.status(err.status ?? 500).json({ error: err.message }));
  const server = app.listen(0);
  t.after(() => server.close());
  const call = async (userId, method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/exit-exam-requests${path}`, {
      method,
      headers: { authorization: `Bearer ${jwt.sign({ sub: userId, ver: 0 }, SECRET)}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { state, call };
}

const validBody = { studentId: STUDENT, courseId: id(101), reasonType: 'NOT_OFFERED', explanation: 'CSEN 1 is offered in Winter only.' };

test('#108 the assigned advisor sees which single failed course can get an exit exam', async (t) => {
  const { call } = setup(t);
  const { status, body } = await call(ADVISOR, 'GET', `/eligibility/${STUDENT}`);
  assert.equal(status, 200);
  assert.equal(body.eligible, true);
  assert.equal(body.course.code, 'CSEN 1');
  assert.deepEqual(body.reasonTypes, ['NOT_OFFERED', 'NO_VALID_PLACEMENT', 'OTHER']);
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/eligibility/${STUDENT}`)).status, 403);
});

test('#108 the assigned advisor requests an exit exam for the single remaining failed course', async (t) => {
  const { state, call } = setup(t);
  const { status, body } = await call(ADVISOR, 'POST', '/', validBody);
  assert.equal(status, 201);
  assert.equal(body.status, 'PENDING');
  assert.deepEqual(state.created, [{ student: STUDENT, course: id(101), requestedBy: ADVISOR,
    reasonType: 'NOT_OFFERED', explanation: 'CSEN 1 is offered in Winter only.' }]);
});

test('#108 an exit exam is refused unless every condition holds', async (t) => {
  const { state, call } = setup(t);
  const refused = async (userId, body, status, error) => {
    const response = await call(userId, 'POST', '/', body);
    assert.equal(response.status, status);
    if (error) assert.match(response.body.error, error);
  };
  await refused(ADVISOR, { ...validBody, explanation: '  ' }, 400, /explanation/);
  await refused(ADVISOR, { ...validBody, reasonType: 'BORED' }, 400, /reasonType/);
  await refused(OTHER_ADVISOR, validBody, 403, /assigned advisor/);
  await refused(COORDINATOR, validBody, 403);
  await refused(STUDENT, validBody, 403);
  await refused(ADVISOR, { ...validBody, studentId: NORMAL_STUDENT }, 400, /not an advising student/);
  await refused(ADVISOR, { ...validBody, courseId: id(102) }, 409, /only remaining failed course/);
  state.records.push(record(state.courses[1], 'completed', 'F'), record(state.courses[1], 'in-progress'));
  state.records = state.records.filter((row) => row.grade !== 'A');
  await refused(ADVISOR, validBody, 409, /exactly one/);
  state.records = [record(state.courses[0], 'completed', 'F'), record(state.courses[0], 'in-progress')];
  await refused(ADVISOR, validBody, 409, /being repeated/);
  state.records = [record(state.courses[0], 'completed', 'F')];
  state.openRequest = { status: 'APPROVED' };
  await refused(ADVISOR, validBody, 409, /approved exit-exam request/);
  assert.equal(state.created.length, 0);
});

test('#109 after a rejection the same course cannot be requested again; another course can', async (t) => {
  const { state, call } = setup(t);
  state.requests.push({ _id: REQUEST, student: STUDENT, course: id(101), status: 'REJECTED' });
  const eligibility = await call(ADVISOR, 'GET', `/eligibility/${STUDENT}`);
  assert.equal(eligibility.body.eligible, false);
  assert.equal(eligibility.body.reason, 'An exit exam for CSEN 1 was already rejected, so it cannot be requested again');
  const again = await call(ADVISOR, 'POST', '/', validBody);
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'An exit exam for CSEN 1 was already rejected, so it cannot be requested again');
  assert.equal(state.created.length, 0);

  // CSEN 1 is passed later and CSEN 2 becomes the only failed course
  state.records = [record(state.courses[0], 'completed', 'C'), record(state.courses[1], 'completed', 'F')];
  assert.equal((await call(ADVISOR, 'POST', '/', { ...validBody, courseId: id(102) })).status, 201);
});

test('#109 the Coordinator approves or rejects a pending request with a response note, once', async (t) => {
  const { state, call } = setup(t);
  state.requests = [{ _id: REQUEST, student: { _id: STUDENT }, course: { _id: id(101), code: 'CSEN 1' }, status: 'PENDING' }];
  assert.equal((await call(COORDINATOR, 'PATCH', `/${REQUEST}/decision`, { decision: 'APPROVED' })).status, 400);
  assert.equal((await call(COORDINATOR, 'PATCH', `/${REQUEST}/decision`, { decision: 'MAYBE', responseNote: 'x' })).status, 400);
  assert.equal((await call(ADVISOR, 'PATCH', `/${REQUEST}/decision`, { decision: 'APPROVED', responseNote: 'x' })).status, 403);
  const { status, body } = await call(COORDINATOR, 'PATCH', `/${REQUEST}/decision`, { decision: 'REJECTED', responseNote: ' Offered in Summer. ' });
  assert.equal(status, 200);
  assert.equal(body.status, 'REJECTED');
  assert.equal(body.responseNote, 'Offered in Summer.');
  assert.equal(state.updates[0].update.$set.decidedBy, COORDINATOR);
  state.requests[0].status = 'REJECTED';
  assert.equal((await call(COORDINATOR, 'PATCH', `/${REQUEST}/decision`, { decision: 'APPROVED', responseNote: 'x' })).status, 409);
  assert.equal((await call(COORDINATOR, 'PATCH', `/${id(99)}/decision`, { decision: 'APPROVED', responseNote: 'x' })).status, 404);
});

test('#109 the Coordinator lists every request; an advisor only those of students assigned to them', async (t) => {
  const { state, call } = setup(t);
  assert.equal((await call(COORDINATOR, 'GET', '/?status=PENDING')).status, 200);
  assert.deepEqual(state.finds.pop(), { status: 'PENDING' });
  assert.equal((await call(COORDINATOR, 'GET', '/?status=LOST')).status, 400);
  assert.equal((await call(ADVISOR, 'GET', '/')).status, 200);
  assert.deepEqual(state.finds.pop(), { student: { $in: [STUDENT] } });
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/?studentId=${STUDENT}`)).status, 200);
  assert.deepEqual(state.finds.pop(), { student: { $in: [] } });
  assert.equal((await call(STUDENT, 'GET', '/')).status, 403);
});

test('#109 one request is visible to the Coordinator and the assigned advisor only', async (t) => {
  const { state, call } = setup(t);
  state.requests = [{ _id: REQUEST, student: { _id: STUDENT }, status: 'PENDING' }];
  assert.equal((await call(COORDINATOR, 'GET', `/${REQUEST}`)).status, 200);
  assert.equal((await call(ADVISOR, 'GET', `/${REQUEST}`)).status, 200);
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/${REQUEST}`)).status, 404);
  assert.equal((await call(COORDINATOR, 'GET', '/not-an-id')).status, 404);
});

test('#115 an advising student sees the status and Coordinator response of their own requests', async (t) => {
  const { state, call } = setup(t);
  state.requests = [{ _id: REQUEST, student: { _id: STUDENT }, course: { _id: id(101), code: 'CSEN 1', name: 'Course 1' },
    status: 'APPROVED', responseNote: 'Approved for Winter.' }];
  const { status, body } = await call(STUDENT, 'GET', '/me');
  assert.equal(status, 200);
  assert.deepEqual(state.finds.pop(), { student: STUDENT });
  assert.equal(body.requests[0].status, 'APPROVED');
  assert.equal(body.requests[0].responseNote, 'Approved for Winter.');
  assert.equal((await call(NORMAL_STUDENT, 'GET', '/me')).status, 403);
  assert.equal((await call(ADVISOR, 'GET', '/me')).status, 403);
});

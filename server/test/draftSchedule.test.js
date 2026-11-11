import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import DraftSchedule from '../models/draftScheduleModel.js';
import User, { ROLES } from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import Course from '../models/courseModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Preference from '../models/preferenceModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import Schedule from '../models/scheduleModel.js';
import Notification from '../models/notificationModel.js';
import Wallet from '../models/walletModel.js';
import { CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { createDraftSchedule } from '../controllers/draftScheduleController.js';
import draftScheduleRoutes from '../routes/draftScheduleRoutes.js';

const oid = (n) => new mongoose.Types.ObjectId(n.toString(16).padStart(24, '0'));
const ADVISOR = oid(1); const OTHER_ADVISOR = oid(2); const COORDINATOR = oid(3);
const STUDENT = oid(4); const TERM = oid(5); const CALLER = oid(6);
const OPEN = new Date('2020-01-01T00:00:00Z');
const END = new Date('2020-02-01T00:00:00Z');
const RECEIVED = new Date('2020-01-15T12:00:00Z');
const idOf = (value) => String(value?._id ?? value);
const json = (value) => JSON.parse(JSON.stringify(value));
const duplicate = () => Object.assign(new Error('E11000 one_draft_schedule_per_student_term'), {
  code: 11000, keyPattern: { student: 1, academicTerm: 1 },
});

function query(resolve) {
  return {
    select() { return this; }, session(value) { this.sessionValue = value; return this; }, lean() { return this; },
    then(yes, no) { return Promise.resolve().then(() => resolve(this)).then(yes, no); },
  };
}

function fixture(t) {
  const state = {
    users: new Map([
      [idOf(ADVISOR), { _id: ADVISOR, role: 'advisor', isActive: true, tokenVersion: 0 }],
      [idOf(OTHER_ADVISOR), { _id: OTHER_ADVISOR, role: 'advisor', isActive: true, tokenVersion: 0 }],
      [idOf(COORDINATOR), { _id: COORDINATOR, role: 'coordinator', isActive: true, tokenVersion: 0 }],
      [idOf(STUDENT), { _id: STUDENT, role: 'advising_student', isActive: true, currentSemester: 13, assignedAdvisor: ADVISOR }],
    ]),
    terms: [{ _id: TERM, isActive: true, isArchived: false, advisingStart: OPEN, advisingEnd: END }],
    drafts: new Map(), sessions: [], transactions: 0, clock: RECEIVED.getTime(),
    onTransaction: null, beforeSave: null, onDraftRead: null, saveError: null, committedWinner: null,
  };
  const student = state.users.get(idOf(STUDENT));
  t.mock.method(User, 'findById', (id) => query(() => state.users.get(idOf(id)) ?? null));
  t.mock.method(AcademicTerm, 'findOne', (filter) => query(() => state.terms.find((term) =>
    term.isActive === filter.isActive && term.isArchived !== filter.isArchived.$ne) ?? null));
  const init = t.mock.method(DraftSchedule, 'init', async () => DraftSchedule);
  const reads = t.mock.method(DraftSchedule, 'findOne', (filter) => query(async () => {
    await state.onDraftRead?.();
    return [...state.drafts.values()].find((row) => idOf(row.student) === idOf(filter.student)
      && idOf(row.academicTerm) === idOf(filter.academicTerm)) ?? null;
  }));
  const saves = t.mock.method(DraftSchedule.prototype, 'save', async function ({ session }) {
    assert.ok(state.sessions.includes(session));
    await this.validate();
    await state.beforeSave?.(this);
    if (state.saveError) throw state.saveError;
    if ([...state.drafts.values()].some((row) => idOf(row.student) === idOf(this.student)
      && idOf(row.academicTerm) === idOf(this.academicTerm))) throw duplicate();
    const at = new Date(++state.clock);
    this.set({ createdAt: at, updatedAt: at });
    state.drafts.set(idOf(this), this.toObject());
    return this;
  });

  // Simulate the existing shared curriculum lock, including rollback, rather
  // than letting competing callbacks see each other's uncommitted inserts.
  let tail = Promise.resolve();
  t.mock.method(mongoose, 'startSession', async () => {
    const session = {
      withTransaction: async (work, options) => {
        assert.deepEqual(options, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
        const previous = tail;
        let release;
        tail = new Promise((resolve) => { release = resolve; });
        await previous;
        const snapshot = new Map(state.drafts);
        state.transactions += 1;
        try {
          await state.onTransaction?.(state.transactions);
          return await work();
        } catch (error) {
          state.drafts = snapshot;
          // A winner committed by a different transaction is not rolled back
          // with this request's losing insert.
          if (state.committedWinner) {
            state.drafts.set(idOf(state.committedWinner), state.committedWinner);
            state.committedWinner = null;
          }
          throw error;
        } finally { release(); }
      },
      endSession: t.mock.fn(async () => {}),
    };
    state.sessions.push(session);
    return session;
  });
  t.mock.method(OfferingTermLock, 'init', async () => OfferingTermLock);
  const locks = t.mock.method(OfferingTermLock, 'updateOne', async (filter, update, options) => {
    assert.equal(idOf(filter._id), CURRICULUM_LOCK_ID);
    if (update.$inc) assert.ok(state.sessions.includes(options?.session));
    return { matchedCount: 1 };
  });

  const forbidden = [];
  const writes = ['create', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'deleteOne', 'deleteMany', 'bulkWrite'];
  for (const Model of [Course, CourseOffering, Preference, AcademicRecord, StudentSchedule, Schedule, Notification, Wallet]) {
    for (const method of [...writes, 'find', 'findOne', 'findById', 'aggregate', 'exists']) {
      forbidden.push(t.mock.method(Model, method, () => { throw new Error(`#62 must not call ${Model.modelName}.${method}`); }));
    }
    forbidden.push(t.mock.method(Model.prototype, 'save', () => { throw new Error(`#62 must not save ${Model.modelName}`); }));
  }
  for (const Model of [User, AcademicTerm]) {
    for (const method of writes) forbidden.push(t.mock.method(Model, method, () => { throw new Error(`#62 must not write ${Model.modelName}`); }));
    forbidden.push(t.mock.method(Model.prototype, 'save', () => { throw new Error(`#62 must not save ${Model.modelName}`); }));
  }
  t.after(() => {
    assert.ok(forbidden.every((method) => method.mock.callCount() === 0), 'An unrelated feature was read or written');
    for (const session of state.sessions) assert.equal(session.endSession.mock.callCount(), 1);
  });
  return { state, student, init, reads, saves, locks };
}

function response(resolve) {
  return {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = json(body); resolve?.(this); return this; },
  };
}
async function create({ body = { studentId: idOf(STUDENT) }, actor = ADVISOR, role = 'advisor', receivedAt = RECEIVED } = {}) {
  const res = response();
  await createDraftSchedule({ body, user: { _id: actor, role }, draftScheduleReceivedAt: receivedAt }, res,
    (error) => { res.forwarded = error; });
  return res;
}

test('the draft model has only identity snapshots and timestamps, with a unique student/term index', async () => {
  assert.equal(DraftSchedule.collection.name, 'DraftSchedule');
  const doc = new DraftSchedule({ advisor: ADVISOR, student: STUDENT, semesterNumber: 13, academicTerm: TERM });
  await doc.validate();
  assert.deepEqual(Object.keys(doc.toObject()).sort(), ['_id', 'academicTerm', 'advisor', 'semesterNumber', 'student']);
  assert.throws(() => new DraftSchedule({ ...doc.toObject(), courses: [] }), /not in schema/);
  const index = DraftSchedule.schema.indexes().find(([keys]) => keys.student === 1 && keys.academicTerm === 1);
  assert.equal(index?.[1].unique, true);
});

test('assigned Advisor and Coordinator create only the server-derived identity record, including semester 13', async (t) => {
  const { state, locks } = fixture(t);
  for (const [actor, role] of [[ADVISOR, 'advisor'], [COORDINATOR, 'coordinator']]) {
    state.drafts.clear();
    const res = await create({ actor, role });
    assert.equal(res.statusCode, 201);
    assert.equal(res.forwarded, undefined);
    assert.deepEqual(Object.keys(res.body.schedule).sort(), ['_id', 'academicTerm', 'advisor', 'createdAt', 'semesterNumber', 'student', 'updatedAt']);
    assert.equal(res.body.schedule.advisor, idOf(ADVISOR));
    assert.equal(res.body.schedule.student, idOf(STUDENT));
    assert.equal(res.body.schedule.semesterNumber, 13);
    assert.equal(res.body.schedule.academicTerm, idOf(TERM));
    assert.equal(state.drafts.size, 1);
  }
  assert.equal(locks.mock.calls.filter(({ arguments: [, update] }) => update.$inc).length, 2);
});

test('malformed bodies and client-supplied identity, term, preference or course fields are rejected before database work', async (t) => {
  const { init } = fixture(t);
  const bodies = [null, [], {}, { studentId: '61-1234' }, { studentId: 4 }, { studentId: { $ne: null } }];
  for (const field of ['advisor', 'advisorId', 'student', 'semesterNumber', 'currentSemester', 'academicTerm', 'termId', 'courses', 'preferences', 'receivedAt']) {
    bodies.push({ studentId: idOf(STUDENT), [field]: 'client-value' });
  }
  for (const body of bodies) {
    const res = await create({ body });
    assert.deepEqual([res.statusCode, res.body.code], [400, 'INVALID_REQUEST']);
  }
  assert.equal(init.mock.callCount(), 0);
});

test('another Advisor is forbidden and missing students return 404', async (t) => {
  const { state, saves } = fixture(t);
  assert.deepEqual((await create({ actor: OTHER_ADVISOR })).body.code, 'NOT_ASSIGNED_ADVISOR');
  assert.equal((await create({ actor: OTHER_ADVISOR })).statusCode, 403);
  state.users.delete(idOf(STUDENT));
  const missing = await create();
  assert.deepEqual([missing.statusCode, missing.body.code], [404, 'STUDENT_NOT_FOUND']);
  assert.equal(saves.mock.callCount(), 0);
});

test('unsuitable students, invalid semesters and missing/inactive/non-Advisor assignments return 409', async (t) => {
  const { state, student, saves } = fixture(t);
  const baseline = { ...student };
  const cases = [
    [{ role: 'normal_student' }, 'NOT_ADVISING_STUDENT'],
    [{ isActive: false }, 'STUDENT_INACTIVE'],
    [{ assignedAdvisor: null }, 'ADVISOR_REQUIRED'],
    [{ assignedAdvisor: 'invalid' }, 'ADVISOR_REQUIRED'],
    ...[undefined, 0, -1, 1.5, '13', Infinity].map((currentSemester) => [{ currentSemester }, 'INVALID_STUDENT_SEMESTER']),
    [{ assignedAdvisor: oid(99) }, 'ADVISOR_UNAVAILABLE'],
    [{ assignedAdvisor: COORDINATOR }, 'ADVISOR_UNAVAILABLE'],
  ];
  for (const [changes, code] of cases) {
    Object.assign(student, baseline, changes);
    const res = await create({ actor: COORDINATOR, role: 'coordinator' });
    assert.deepEqual([res.statusCode, res.body.code], [409, code]);
  }
  Object.assign(student, baseline);
  state.users.get(idOf(ADVISOR)).isActive = false;
  assert.deepEqual((await create({ actor: COORDINATOR, role: 'coordinator' })).body.code, 'ADVISOR_UNAVAILABLE');
  assert.equal(saves.mock.callCount(), 0);
});

test('creation uses the active non-archived term and refuses absent terms or invalid window setup', async (t) => {
  const { state, saves } = fixture(t);
  const initial = { ...state.terms[0] };
  for (const changes of [{ isActive: false }, { isArchived: true }]) {
    state.terms = [{ ...initial, ...changes }];
    const res = await create();
    assert.deepEqual([res.statusCode, res.body.code], [409, 'NO_ACTIVE_TERM']);
  }
  for (const changes of [{ advisingStart: null }, { advisingEnd: undefined }, { advisingEnd: 'invalid' }, { advisingStart: END, advisingEnd: OPEN }]) {
    state.terms = [{ ...initial, ...changes }];
    const res = await create();
    assert.deepEqual([res.statusCode, res.body.code], [409, 'ADVISING_WINDOW_NOT_CONFIGURED']);
  }
  assert.equal(saves.mock.callCount(), 0);
});

test('receipt time opens inclusively and closes exclusively, including when a draft already exists', async (t) => {
  const { saves } = fixture(t);
  assert.equal((await create({ receivedAt: OPEN })).statusCode, 201);
  assert.equal((await create()).statusCode, 200);
  for (const [receivedAt, code] of [[new Date(OPEN.getTime() - 1), 'ADVISING_WINDOW_NOT_OPEN'], [END, 'ADVISING_WINDOW_CLOSED']]) {
    const res = await create({ receivedAt });
    assert.deepEqual([res.statusCode, res.body.code], [403, code]);
  }
  assert.equal(saves.mock.callCount(), 1);
  // All trusted receipts are in 2020; using today's save-time clock would fail.
});

test('repeated creation returns the original record and timestamps without refreshing snapshot values', async (t) => {
  const { state, student, saves } = fixture(t);
  const first = await create();
  const stored = state.drafts.get(first.body.schedule._id);
  student.currentSemester = 14;
  student.assignedAdvisor = OTHER_ADVISOR;
  const again = await create({ actor: OTHER_ADVISOR });
  assert.equal(again.statusCode, 200);
  assert.deepEqual(again.body, first.body);
  assert.equal(state.drafts.get(first.body.schedule._id), stored);
  assert.equal(saves.mock.callCount(), 1);
  assert.equal((await create()).statusCode, 403, 'The former Advisor cannot use retries to bypass current assignment');
});

test('term activation is observed under the shared lock and another term permits a separate draft', async (t) => {
  const { state } = fixture(t);
  const first = await create();
  const nextTerm = { ...state.terms[0], _id: oid(50) };
  state.onTransaction = () => { state.terms[0].isActive = false; state.terms = [state.terms[0], nextTerm]; };
  const second = await create();
  assert.equal(second.statusCode, 201);
  assert.equal(second.body.schedule.academicTerm, idOf(nextTerm));
  assert.notEqual(first.body.schedule._id, second.body.schedule._id);
  assert.equal(state.drafts.size, 2);
});

test('a duplicate-key loser retries in a fresh transaction and returns the unchanged winner', async (t) => {
  const { state, saves } = fixture(t);
  state.beforeSave = async (doc) => {
    state.beforeSave = null;
    state.committedWinner = { ...doc.toObject(), _id: oid(88), createdAt: OPEN, updatedAt: OPEN };
    throw duplicate();
  };
  const res = await create();
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.schedule._id, idOf(oid(88)));
  assert.equal(res.body.schedule.updatedAt, OPEN.toISOString());
  assert.equal(state.transactions, 2);
  assert.equal(saves.mock.callCount(), 1);
  assert.equal(state.drafts.size, 1);
});

test('duplicate recovery revalidates the advising window rather than bypassing it', async (t) => {
  const { state } = fixture(t);
  state.beforeSave = async (doc) => {
    state.beforeSave = null;
    state.committedWinner = { ...doc.toObject(), _id: oid(88), createdAt: OPEN, updatedAt: OPEN };
    throw duplicate();
  };
  state.onTransaction = (attempt) => { if (attempt === 2) state.terms[0].advisingEnd = RECEIVED; };
  const res = await create();
  assert.deepEqual([res.statusCode, res.body.code], [403, 'ADVISING_WINDOW_CLOSED']);
  assert.equal(state.drafts.size, 1);
});

test('competing creation requests create one draft and all return its identity', async (t) => {
  const { state, saves } = fixture(t);
  const results = await Promise.all(Array.from({ length: 8 }, () => create()));
  assert.equal(results.filter((res) => res.statusCode === 201).length, 1);
  assert.equal(results.filter((res) => res.statusCode === 200).length, 7);
  assert.equal(new Set(results.map((res) => res.body.schedule._id)).size, 1);
  assert.equal(state.drafts.size, 1);
  assert.equal(saves.mock.callCount(), 1);
});

test('database failures are forwarded without success, unrelated duplicate errors are not swallowed', async (t) => {
  const { state } = fixture(t);
  for (const error of [new Error('storage failed'), Object.assign(new Error('duplicate _id'), { code: 11000, keyPattern: { _id: 1 } })]) {
    state.saveError = error;
    const res = await create();
    assert.equal(res.forwarded, error);
    assert.equal(res.body, undefined);
    assert.equal(state.drafts.size, 0);
  }
});

test('missing/invalid trusted receipt time fails before database work', async (t) => {
  const { init } = fixture(t);
  for (const receivedAt of [null, '2020-01-15', new Date('invalid')]) {
    const res = await create({ receivedAt });
    assert.match(res.forwarded?.message ?? '', /receipt time/);
    assert.equal(res.body, undefined);
  }
  assert.equal(init.mock.callCount(), 0);
});

test('the mounted route captures server time and enforces authentication, live account state and allowed roles', async (t) => {
  const { state, student, init } = fixture(t);
  state.terms[0].advisingStart = new Date(Date.now() - 3600000);
  state.terms[0].advisingEnd = new Date(Date.now() + 3600000);
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'draft-schedule-test-secret';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const token = jwt.sign({ sub: idOf(CALLER), ver: 0 }, process.env.JWT_SECRET);
  function request(authorization = `Bearer ${token}`) {
    return new Promise((resolve, reject) => {
      const res = response(resolve);
      const req = { method: 'POST', url: '/', body: { studentId: idOf(STUDENT) },
        draftScheduleReceivedAt: OPEN, get: () => authorization };
      draftScheduleRoutes.handle(req, res, (error) => reject(error ?? new Error('Request was not handled')));
    });
  }
  for (const role of ROLES) {
    state.drafts.clear();
    state.users.set(idOf(CALLER), { _id: CALLER, role, isActive: true, tokenVersion: 0 });
    student.assignedAdvisor = role === 'advisor' ? CALLER : ADVISOR;
    const res = await request();
    assert.equal(res.statusCode, ['advisor', 'coordinator'].includes(role) ? 201 : 403, role);
  }
  const before = init.mock.callCount();
  assert.equal((await request('')).statusCode, 401);
  assert.equal((await request('Bearer invalid')).statusCode, 401);
  state.users.set(idOf(CALLER), { _id: CALLER, role: 'coordinator', isActive: false, tokenVersion: 0 });
  assert.equal((await request()).statusCode, 403);
  state.users.get(idOf(CALLER)).isActive = true;
  state.users.get(idOf(CALLER)).tokenVersion = 1;
  assert.equal((await request()).statusCode, 401);
  state.users.delete(idOf(CALLER));
  assert.equal((await request()).statusCode, 401);
  assert.equal(init.mock.callCount(), before);
  const source = await readFile(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(source, /app\.use\('\/api\/advising-schedules', draftScheduleRoutes\)/);
});

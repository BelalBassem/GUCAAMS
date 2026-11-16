// #122 Coordinator pending-work dashboard: route, authorization and the complete response.
// Run with the database disabled:
//   node --import ./test/noDatabase.js --test test/dashboard.test.js
// Every model read is served from in-memory fixtures; every model write is recorded and refused.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test, { after } from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import MandatoryCourseRemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import SwapRequest from '../models/swapRequestModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import GraduationPlan from '../models/graduationPlanModel.js';
import router from '../routes/dashboardRoutes.js';
import { getPendingWorkHandler } from '../controllers/dashboardController.js';
import { readPendingWork, PENDING_ITEM_TYPES, ACTION_BY } from '../controllers/pendingWorkService.js';

const SECRET = 'pending-work-dashboard-test-secret';
const previousSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = SECRET;
after(() => {
  if (previousSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousSecret;
});

// ---------- fixtures ----------
const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const s = (n) => String(oid(n));
const d = (day, hour = 9) => new Date(`2026-11-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`);
const AS_OF = new Date('2026-11-14T10:00:00Z');

// The swap window ends far in the future, so the route tests (which use the real clock) stay valid.
const TERM = { _id: oid(900), name: 'Winter 2026', isActive: true, isArchived: false, scheduleSwapEnd: new Date('2099-01-01T00:00:00Z') };
const OLD_TERM = { _id: oid(901), name: 'Summer 2026', isActive: false, isArchived: false, scheduleSwapEnd: new Date('2026-08-01T00:00:00Z') };
const MAJOR = oid(950);
const COURSE_1 = { _id: oid(800), code: 'CSEN 501', name: 'Databases' };
const COURSE_2 = { _id: oid(801), code: 'CSEN 502', name: 'Networks' };

const account = (n, role, extra = {}) => ({ _id: oid(n), role, isActive: true, tokenVersion: 0, fullName: `User ${n}`, email: `user${n}@guc.edu.eg`, updatedAt: d(1), ...extra });
const COORDINATOR = account(1, 'coordinator', { fullName: 'Marwa Ezzat' });
const INACTIVE_COORDINATOR = account(2, 'coordinator', { isActive: false });
const ADMINISTRATOR = account(3, 'administrator');
const ADVISOR = account(10, 'advisor', { fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg' });
const STAFF = account(11, 'staff', { fullName: 'Former Student Now Staff' });
const DELETED = oid(98); // no account at all
const DELETED_2 = oid(97);
const DELETED_ADVISOR = oid(99);

const student = (n, role, fullName, extra = {}) => account(n, role, { fullName, studentId: `55-${String(n).padStart(4, '0')}`, assignedAdvisor: null, ...extra });
const A1 = student(21, 'advising_student', 'Amira Adel', { assignedAdvisor: ADVISOR._id });
const A2 = student(22, 'advising_student', 'Bassel Bakr', { isActive: false });
const A3 = student(23, 'advising_student', 'Celine Kamal', { assignedAdvisor: DELETED_ADVISOR });
const A4 = student(24, 'advising_student', 'Dina Farouk', { assignedAdvisor: ADVISOR._id });
const A5 = student(25, 'advising_student', 'Eslam Nabil'); // was a normal student when he opened his swap
const N1 = student(31, 'normal_student', 'Farida Hassan');
const N2 = student(32, 'normal_student', 'Ghada Samir', { isActive: false });
const N3 = student(33, 'normal_student', 'Hany Lotfy');
const N4 = student(34, 'normal_student', 'Islam Tarek');
const N5 = student(35, 'normal_student', 'Jana Mostafa');
const STUDENTS = [A1, A2, A3, A4, A5, N1, N2, N3, N4, N5];

const assignment = (n, studentId, term, groupNumber, tutorialNumber, updatedAt, extra = {}) => ({
  _id: oid(n), student: studentId, academicTerm: term._id, major: MAJOR, semesterNumber: 5, groupNumber, tutorialNumber, updatedAt, ...extra,
});
const draft = (n, studentId, status, revision, updatedAt = d(4)) => ({ _id: oid(n), student: studentId, academicTerm: TERM._id, status, revision, updatedAt });
const pending = (n, studentId, course, extra = {}) => ({ _id: oid(n), student: studentId, academicTerm: TERM._id, course, status: 'PENDING', ...extra });
const hours = (n, studentId, status, extra = {}) => ({
  _id: oid(n), student: studentId, academicTerm: TERM._id, status, totalHours: 3, isPaid: false, hoursActivated: false,
  createdAt: d(1), updatedAt: d(1), ...extra,
});
const charge = (n, requestN, settlementStatus, settlementOption = null) => ({ _id: oid(n), request: oid(requestN), settlementStatus, settlementOption, updatedAt: d(9) });
const swap = (n, studentId, scheduleN, groupNumber, tutorialNumber, extra = {}) => ({
  _id: oid(n), student: studentId, academicTerm: TERM._id, major: MAJOR, semesterNumber: 5,
  originalAssignment: { studentSchedule: oid(scheduleN), groupNumber, tutorialNumber },
  preferences: [{ groupNumber: 9, tutorialNumber: 1 }], status: 'OPEN', submittedAt: d(6), closedAt: null, completion: null,
  createdAt: d(6), updatedAt: d(6), ...extra,
});

// One dataset that exercises every case at once. Expected results are listed in the tests.
function fullWorld() {
  return {
    users: [COORDINATOR, INACTIVE_COORDINATOR, ADMINISTRATOR, ADVISOR, STAFF, ...STUDENTS],
    terms: [TERM, OLD_TERM],
    courses: [COURSE_1, COURSE_2],
    assignments: [
      assignment(501, N1._id, TERM, 3, 2, d(2)), assignment(502, N1._id, OLD_TERM, 7, 1, d(12)),
      assignment(503, N2._id, OLD_TERM, 4, 1, d(3)), assignment(504, N3._id, TERM, 5, 1, d(11)),
      assignment(505, N4._id, TERM, 3, 2, d(11)), assignment(506, N5._id, TERM, 2, 2, d(5)),
      assignment(507, A5._id, TERM, 6, 1, d(2)),
    ],
    drafts: [draft(401, A1._id, 'READY_FOR_STUDENT_REVIEW', 3), draft(403, A3._id, 'DRAFT', 7), draft(404, A4._id, 'PROCESSED', 5)],
    activities: [
      { _id: oid(451), draft: oid(403), action: 'PROCESSED', scheduleRevision: 6, createdAt: d(3) },
      { _id: oid(452), draft: oid(403), action: 'REOPENED', scheduleRevision: 7, createdAt: d(4) },
      { _id: oid(453), draft: oid(404), action: 'PROCESSED', scheduleRevision: 5, createdAt: d(5) },
    ],
    slotChanges: [
      pending(601, A1._id, COURSE_1._id, { componentType: 'TUTORIAL', submittedAt: d(3), updatedAt: d(3) }),
      pending(602, A1._id, COURSE_2._id, { componentType: 'LAB', submittedAt: d(4), updatedAt: d(4) }),
      pending(603, DELETED, COURSE_1._id, { componentType: 'LECTURE', submittedAt: d(8), updatedAt: d(8) }),
    ],
    removals: [
      pending(611, A1._id, COURSE_1._id, { createdAt: d(5), updatedAt: d(5) }),
      pending(612, A1._id, COURSE_2._id, { createdAt: d(6), updatedAt: d(6) }),
      pending(613, STAFF._id, COURSE_2._id, { createdAt: d(7), updatedAt: d(7) }),
    ],
    extraHours: [
      hours(621, A1._id, 'PENDING', { createdAt: d(2), updatedAt: d(2) }),
      hours(622, A1._id, 'APPROVED', { totalHours: 2 }), // approved, no charge yet
      hours(623, A3._id, 'APPROVED', { createdAt: d(7), updatedAt: d(7) }), // gateway payment failed
      hours(624, A3._id, 'APPROVED', { hoursActivated: true }), // deferred
      hours(625, A4._id, 'APPROVED', { isPaid: true, hoursActivated: true }), // paid by wallet
      hours(626, A4._id, 'APPROVED', { createdAt: d(8), updatedAt: d(8) }), // gateway cancelled
      hours(627, A4._id, 'APPROVED'), // deferral cancelled by staff (final)
    ],
    charges: [
      charge(653, 623, 'FAILED', 'PAY_NOW'), charge(654, 624, 'DEFERRED_TO_NEXT_INSTALLMENT', 'NEXT_INSTALLMENT'),
      charge(655, 625, 'PAID', 'PAY_NOW'), charge(656, 626, 'CANCELLED', 'PAY_NOW'),
      charge(657, 627, 'CANCELLED', 'NEXT_INSTALLMENT'),
    ],
    swaps: [
      swap(701, N1._id, 501, 3, 2), // valid open request
      swap(702, N3._id, 590, 3, 2, { status: 'COMPLETED', closedAt: d(11), submittedAt: d(5), createdAt: d(5),
        completion: { completedBy: N4._id, requesterNewAssignment: { groupNumber: 5, tutorialNumber: 1 } } }),
      swap(703, N4._id, 591, 5, 1, { status: 'EXPIRED', closedAt: d(11), closeReason: 'ASSIGNMENT_CHANGED', submittedAt: d(4), createdAt: d(4) }),
      swap(704, N5._id, 506, 2, 1), // stale: the live tutorial is 2, the request says 1
      swap(705, A5._id, 507, 6, 1), // opened as a normal student, still valid
    ],
    exitExams: [
      { _id: oid(761), student: A2._id, course: COURSE_1._id, status: 'PENDING', createdAt: d(9) },
      { _id: oid(762), student: DELETED, course: COURSE_2._id, status: 'PENDING', createdAt: d(10) },
    ],
    plans: [
      { _id: oid(781), student: A2._id, status: 'SUBMITTED', submittedAt: d(10), updatedAt: d(10) },
      { _id: oid(782), student: DELETED, status: 'DRAFT', updatedAt: d(9) },
      { _id: oid(783), student: DELETED_2, status: 'SUBMITTED', submittedAt: d(12), updatedAt: d(12) },
    ],
  };
}

// ---------- in-memory Mongoose ----------
const idText = (value) => (value == null ? value : String(value._id ?? value));
const same = (first, second) => (first == null || second == null ? first == second : idText(first) === idText(second));
const valueAt = (row, path) => path.split('.').reduce((value, key) => value?.[key], row);

// The filter operators the services send: equality (ids compared by value), $in, $nin, $ne, $or.
function matches(row, filter = {}) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some((branch) => matches(row, branch));
    const value = valueAt(row, key);
    if (condition && typeof condition === 'object' && !(condition instanceof Date) && !mongoose.isValidObjectId(condition)) {
      return Object.entries(condition).every(([operator, operand]) => {
        if (operator === '$in') return operand.some((entry) => same(entry, value));
        if (operator === '$nin') return !operand.some((entry) => same(entry, value));
        if (operator === '$ne') return !same(operand, value);
        throw new Error(`Unsupported operator ${operator}`);
      });
    }
    return same(condition, value);
  });
}

const comparable = (value) => (value instanceof Date ? value.getTime() : value);
const sortBy = (spec) => (first, second) => {
  for (const [key, direction] of Object.entries(spec)) {
    const a = comparable(valueAt(first, key));
    const b = comparable(valueAt(second, key));
    if (a < b) return -direction;
    if (a > b) return direction;
  }
  return 0;
};

// populate(path, 'a b') replaces a reference with { _id, a, b } of the referenced document,
// or null when it no longer exists, as Mongoose does. Fixtures are never mutated.
function populated(rows, path, fields, lookup) {
  const pick = (doc) => (doc ? Object.fromEntries([['_id', doc._id], ...fields.split(' ').map((field) => [field, doc[field]])]) : null);
  return rows.map((row) => (row[path] == null ? row : { ...row, [path]: pick(lookup.find((doc) => same(doc._id, row[path]))) }));
}

function fakeQuery(result, log, { failure = null, lookups = {} } = {}) {
  let value = Array.isArray(result) ? result.map((row) => ({ ...row })) : (result ? { ...result } : result);
  const chain = {
    select(...args) { log.push(['select', ...args]); return chain; },
    lean(...args) { log.push(['lean', ...args]); return chain; },
    session(...args) { log.push(['session', ...args]); return chain; },
    sort(spec) { log.push(['sort', spec]); if (Array.isArray(value)) value = [...value].sort(sortBy(spec)); return chain; },
    populate(path, fields) {
      log.push(['populate', path, fields]);
      if (!lookups[path]) throw new Error(`No lookup for populate(${path})`);
      value = Array.isArray(value) ? populated(value, path, fields, lookups[path]) : populated([value], path, fields, lookups[path])[0];
      return chain;
    },
    then(resolve, reject) { return (failure ? Promise.reject(failure) : Promise.resolve(value)).then(resolve, reject); },
  };
  return chain;
}

const MODELS = {
  User: [User, 'users'], AcademicTerm: [AcademicTerm, 'terms'], StudentSchedule: [StudentSchedule, 'assignments'],
  DraftSchedule: [DraftSchedule, 'drafts'], ScheduleActivity: [ScheduleActivity, 'activities'],
  SlotChangeRequest: [SlotChangeRequest, 'slotChanges'], MandatoryCourseRemovalRequest: [MandatoryCourseRemovalRequest, 'removals'],
  ExtraHoursRequest: [ExtraHoursRequest, 'extraHours'], ExtraHoursCharge: [ExtraHoursCharge, 'charges'],
  SwapRequest: [SwapRequest, 'swaps'], ExitExamRequest: [ExitExamRequest, 'exitExams'], GraduationPlan: [GraduationPlan, 'plans'],
};
const WRITE_METHODS = ['create', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findByIdAndUpdate',
  'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndDelete', 'bulkWrite'];

function install(t, world = fullWorld(), { failOn = null } = {}) {
  const calls = { reads: [], writes: [] };
  const lookups = { assignedAdvisor: world.users, course: world.courses, academicTerm: world.terms };
  for (const [name, [model, key]] of Object.entries(MODELS)) {
    const rows = world[key] ?? [];
    const failure = failOn === name ? new Error(`${name} read failed`) : null;
    t.mock.method(model, 'find', (filter) => {
      const log = [];
      calls.reads.push({ model: name, method: 'find', filter, log });
      return fakeQuery(rows.filter((row) => matches(row, filter)), log, { failure, lookups });
    });
    t.mock.method(model, 'findOne', (filter) => {
      const log = [];
      calls.reads.push({ model: name, method: 'findOne', filter, log });
      return fakeQuery(rows.find((row) => matches(row, filter)) ?? null, log, { failure, lookups });
    });
    t.mock.method(model, 'findById', (id) => {
      const log = [];
      calls.reads.push({ model: name, method: 'findById', filter: { _id: id }, log });
      return fakeQuery(rows.find((row) => same(row._id, id)) ?? null, log, { lookups });
    });
    for (const method of WRITE_METHODS) {
      if (typeof model[method] !== 'function') continue;
      t.mock.method(model, method, () => { calls.writes.push(`${name}.${method}`); throw new Error('Writes are forbidden'); });
    }
    t.mock.method(model.prototype, 'save', () => { calls.writes.push(`${name}.save`); throw new Error('Writes are forbidden'); });
  }
  return calls;
}
const readsOf = (calls, model) => calls.reads.filter((read) => read.model === model);

// ---------- request helpers ----------
function response() {
  return { statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; } };
}
const routeLayer = (path) => router.stack.find((layer) => layer.route?.path === path && layer.route.methods.get);
const tokenFor = (user, extra = {}) => jwt.sign({ sub: String(user._id), ver: 0, ...extra }, SECRET);

// Runs the real middleware chain of GET /pending-work in order, stopping where a layer answers.
async function runRoute(headers = {}, query = {}) {
  const req = { query, params: {}, get: (name) => headers[name.toLowerCase()] };
  const res = response();
  for (const { handle } of routeLayer('/pending-work').route.stack) {
    let proceed = false;
    let failure;
    await handle(req, res, (error) => { proceed = true; failure = error; });
    if (failure) return { res, failure };
    if (!proceed) return { res };
  }
  return { res };
}
const asCoordinator = () => runRoute({ authorization: `Bearer ${tokenFor(COORDINATOR)}` });

const byId = (rows) => Object.fromEntries(rows.map((row) => [row.id, row]));
const keyOf = (item) => `${item.type}:${item.id}`;

// ---------- 1. Route, authentication and Coordinator-only authorization ----------
test('1a: only GET /pending-work is registered, with requireAuth then the Coordinator role check', () => {
  const routes = router.stack.filter((layer) => layer.route);
  assert.deepEqual(routes.map((layer) => layer.route.path), ['/pending-work']);
  assert.deepEqual(Object.keys(routes[0].route.methods).filter((method) => routes[0].route.methods[method]), ['get']);
  assert.equal(routes[0].route.stack.length, 3);
  assert.equal(routes[0].route.stack[2].handle, getPendingWorkHandler);
});

test('1b: missing, malformed, invalid, stale and orphaned tokens get 401 from the existing requireAuth', async (t) => {
  const calls = install(t);
  const cases = [
    [{}, 'Authentication required'],
    [{ authorization: 'Token abc' }, 'Authentication required'],
    [{ authorization: `Bearer ${tokenFor(COORDINATOR)} extra` }, 'Authentication required'],
    [{ authorization: 'Bearer not-a-jwt' }, 'Invalid or expired token'],
    [{ authorization: `Bearer ${jwt.sign({ sub: String(COORDINATOR._id), ver: 0 }, 'wrong-secret')}` }, 'Invalid or expired token'],
    [{ authorization: `Bearer ${tokenFor({ _id: DELETED })}` }, 'Invalid or expired token'], // account deleted
    [{ authorization: `Bearer ${tokenFor(COORDINATOR, { ver: 1 })}` }, 'Invalid or expired token'], // token version moved
  ];
  for (const [headers, error] of cases) {
    const { res } = await runRoute(headers);
    assert.equal(res.statusCode, 401, JSON.stringify(headers));
    assert.deepEqual(res.body, { error });
  }
  assert.deepEqual(readsOf(calls, 'User').filter((read) => read.method === 'find'), [], 'no dashboard read happened');
});

test('1c: a deactivated Coordinator gets 403 "Account is deactivated" from requireAuth', async (t) => {
  install(t);
  const { res } = await runRoute({ authorization: `Bearer ${tokenFor(INACTIVE_COORDINATOR)}` });
  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.body, { error: 'Account is deactivated' });
});

test('1d: administrators, advisors, staff and both student roles get 403 from requireRole', async (t) => {
  install(t);
  for (const user of [ADMINISTRATOR, ADVISOR, STAFF, A1, N1]) {
    const { res } = await runRoute({ authorization: `Bearer ${tokenFor(user)}` });
    assert.equal(res.statusCode, 403, user.role);
    assert.deepEqual(res.body, { error: 'You do not have permission to perform this action' });
  }
});

test('1e: an active Coordinator gets 200 with the dashboard', async (t) => {
  install(t);
  const { res, failure } = await asCoordinator();
  assert.equal(failure, undefined);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.academicTerm.name, 'Winter 2026');
});

test('1f: any query parameter gets 400 INVALID_QUERY before anything is read', async (t) => {
  const calls = install(t);
  for (const query of [{ studentType: 'NORMAL' }, { page: '1' }, { '': '' }]) {
    const res = response();
    await getPendingWorkHandler({ query }, res, () => assert.fail('next must not be called'));
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, 'INVALID_QUERY');
    assert.equal(typeof res.body.error, 'string');
  }
  assert.deepEqual(calls.reads, []);
});

// ---------- 2-6, 13. The complete response for the full dataset ----------
test('13: the response has exactly the agreed shape, with status codes only', async (t) => {
  install(t);
  const body = await readPendingWork({ asOf: AS_OF });
  assert.deepEqual(Object.keys(body).sort(), ['academicTerm', 'generatedAt', 'items', 'students', 'unlinkedItems']);
  assert.deepEqual(body.academicTerm, { id: s(900), name: 'Winter 2026' });
  assert.equal(body.generatedAt, AS_OF);
  const rowKeys = ['accountStatus', 'advisor', 'blockingSteps', 'currentTermAssignment', 'fullName', 'id', 'latestAssignment',
    'studentId', 'studentType', 'updatedAt', 'workflowStatuses'];
  const itemKeys = ['academicTerm', 'actionBy', 'advisor', 'componentType', 'course', 'id', 'planId', 'settlementStatus', 'status',
    'student', 'submittedAt', 'totalHours', 'type'];
  for (const row of body.students) assert.deepEqual(Object.keys(row).sort(), rowKeys, row.fullName);
  for (const item of body.items) {
    assert.deepEqual(Object.keys(item).sort(), itemKeys, keyOf(item));
    assert.deepEqual(Object.keys(item.student).sort(), ['accountStatus', 'fullName', 'id', 'studentId', 'studentType']);
  }
  for (const item of body.unlinkedItems) {
    assert.deepEqual(Object.keys(item).sort(), [...itemKeys, 'studentAccountId', 'unlinkedReason'].sort(), keyOf(item));
  }
  const text = JSON.stringify(body);
  for (const forbidden of ['"reason"', '"description"', '"meaning"', 'READY_TO_PROCESS', 'processingCheck']) {
    assert.equal(text.includes(forbidden), false, forbidden);
  }
});

test('2: all seven request types appear with their real status, actor and details', async (t) => {
  install(t);
  const items = byId((await readPendingWork({ asOf: AS_OF })).items);
  assert.deepEqual(new Set(Object.values(items).map((item) => item.type)), new Set(PENDING_ITEM_TYPES));
  assert.deepEqual(PENDING_ITEM_TYPES.map((type) => ACTION_BY[type]),
    ['ADVISOR_OR_COORDINATOR', 'COORDINATOR', 'COORDINATOR', 'STUDENT', 'COORDINATOR', 'COORDINATOR', 'OTHER_STUDENTS']);

  assert.deepEqual({ ...items[s(601)], student: undefined, advisor: undefined }, {
    id: s(601), type: 'SLOT_CHANGE', status: 'PENDING', settlementStatus: null, actionBy: 'ADVISOR_OR_COORDINATOR',
    course: { id: s(800), code: 'CSEN 501', name: 'Databases' }, componentType: 'TUTORIAL', totalHours: null, planId: null,
    submittedAt: d(3), academicTerm: { id: s(900), name: 'Winter 2026' }, student: undefined, advisor: undefined,
  });
  assert.equal(items[s(611)].type, 'MANDATORY_REMOVAL');
  assert.equal(items[s(611)].actionBy, 'COORDINATOR');
  assert.deepEqual(items[s(611)].course, { id: s(800), code: 'CSEN 501', name: 'Databases' });
  assert.deepEqual(items[s(611)].submittedAt, d(5));
  assert.equal(items[s(621)].type, 'EXTRA_HOURS');
  assert.equal(items[s(621)].status, 'PENDING');
  assert.equal(items[s(621)].totalHours, 3);
  assert.equal(items[s(622)].type, 'EXTRA_HOURS_PAYMENT');
  assert.equal(items[s(622)].actionBy, 'STUDENT');
  assert.equal(items[s(761)].type, 'EXIT_EXAM');
  assert.equal(items[s(761)].planId, s(781));
  assert.deepEqual(items[s(761)].course, { id: s(800), code: 'CSEN 501', name: 'Databases' });
  assert.equal(items[s(781)].type, 'GRADUATION_PLAN');
  assert.equal(items[s(781)].status, 'SUBMITTED');
  assert.equal(items[s(781)].planId, s(781));
  assert.deepEqual(items[s(781)].submittedAt, d(10));
  assert.equal(items[s(701)].type, 'SWAP_REQUEST');
  assert.equal(items[s(701)].status, 'OPEN');
  assert.equal(items[s(701)].actionBy, 'OTHER_STUDENTS');
});

test('3: every student has every applicable status and every blocking step', async (t) => {
  install(t);
  const rows = byId((await readPendingWork({ asOf: AS_OF })).students);
  const expected = {
    [s(21)]: [['READY_FOR_STUDENT_REVIEW', 'CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE'],
      ['CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE', 'SCHEDULE_INVALID']],
    [s(22)]: [['NOT_STARTED'], []],
    [s(23)]: [['REOPENED', 'AWAITING_PAYMENT_CHOICE', 'DEFERRED_TO_NEXT_INSTALLMENT'], ['AWAITING_PAYMENT_CHOICE']],
    [s(24)]: [['PROCESSED', 'AWAITING_PAYMENT_CHOICE'], ['AWAITING_PAYMENT_CHOICE']],
    [s(25)]: [['NOT_STARTED'], []],
    [s(31)]: [['SCHEDULE_ASSIGNED', 'SWAP_REQUEST_OPEN'], []],
    [s(32)]: [['NO_SCHEDULE_YET'], []],
    [s(33)]: [['SCHEDULE_ASSIGNED', 'SWAP_COMPLETED'], []],
    [s(34)]: [['SCHEDULE_ASSIGNED', 'SWAP_COMPLETED', 'SWAP_EXPIRED'], []],
    [s(35)]: [['SCHEDULE_ASSIGNED', 'SWAP_EXPIRED'], []],
  };
  assert.equal(Object.keys(rows).length, STUDENTS.length);
  for (const [id, [statuses, blockers]] of Object.entries(expected)) {
    assert.deepEqual(rows[id].workflowStatuses, statuses, rows[id].fullName);
    assert.deepEqual(rows[id].blockingSteps, blockers, rows[id].fullName);
  }
});

test('4: several pending requests of one student stay separate items', async (t) => {
  install(t);
  const body = await readPendingWork({ asOf: AS_OF });
  const amira = body.items.filter((item) => item.student.id === s(21));
  assert.deepEqual(amira.map(keyOf).sort(), [
    `EXTRA_HOURS:${s(621)}`, `EXTRA_HOURS_PAYMENT:${s(622)}`, `MANDATORY_REMOVAL:${s(611)}`, `MANDATORY_REMOVAL:${s(612)}`,
    `SLOT_CHANGE:${s(601)}`, `SLOT_CHANGE:${s(602)}`,
  ].sort());
  const row = body.students.find((student) => student.id === s(21));
  assert.equal(row.workflowStatuses.filter((status) => status === 'PENDING_APPROVAL').length, 1);
  assert.equal(row.workflowStatuses.filter((status) => status === 'CHANGE_REQUEST_PENDING').length, 1);
});

test('5: inactive students of both types are included and marked INACTIVE in rows and items', async (t) => {
  install(t);
  const body = await readPendingWork({ asOf: AS_OF });
  const rows = byId(body.students);
  assert.equal(rows[s(22)].accountStatus, 'INACTIVE');
  assert.equal(rows[s(32)].accountStatus, 'INACTIVE');
  assert.equal(rows[s(21)].accountStatus, 'ACTIVE');
  assert.equal(byId(body.items)[s(761)].student.accountStatus, 'INACTIVE');
});

test('5b: the student query filters by role only, never by account status', async (t) => {
  const calls = install(t);
  await readPendingWork({ asOf: AS_OF });
  const [studentQuery] = readsOf(calls, 'User');
  assert.deepEqual(studentQuery.filter, { role: { $in: ['normal_student', 'advising_student'] } });
});

test('6: students without a usable Advisor are kept, with advisor null', async (t) => {
  install(t);
  const body = await readPendingWork({ asOf: AS_OF });
  const rows = byId(body.students);
  assert.deepEqual(rows[s(21)].advisor, { id: s(10), fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg' });
  assert.equal(rows[s(22)].advisor, null); // never assigned
  assert.equal(rows[s(23)].advisor, null); // Advisor account deleted
  assert.equal(rows[s(31)].advisor, null); // normal student
  const items = byId(body.items);
  assert.deepEqual(items[s(601)].advisor, rows[s(21)].advisor);
  assert.equal(items[s(623)].advisor, null); // Celine's payment item: her Advisor account was deleted
});

// ---------- 7-8. Assignments and no active term ----------
test('7: the current-term assignment and the latest recorded assignment are separate; advising students have neither', async (t) => {
  install(t);
  const rows = byId((await readPendingWork({ asOf: AS_OF })).students);
  assert.deepEqual(rows[s(31)].currentTermAssignment, { groupNumber: 3, tutorialNumber: 2 });
  assert.deepEqual(rows[s(31)].latestAssignment, {
    academicTerm: { id: s(901), name: 'Summer 2026' }, semesterNumber: 5, groupNumber: 7, tutorialNumber: 1,
  });
  assert.equal(rows[s(32)].currentTermAssignment, null);
  assert.deepEqual(rows[s(32)].latestAssignment.academicTerm, { id: s(901), name: 'Summer 2026' });
  assert.equal(rows[s(25)].currentTermAssignment, null);
  assert.equal(rows[s(25)].latestAssignment, null);
});

// Commit 6: with no active term, every non-archived term is an earlier term, so its pending staff
// requests and every unsettled payment are still listed. Statuses, drafts and swaps stay term-bound.
test('8: without an active term no stage is claimed and no swap is listed, but actionable requests remain', async (t) => {
  const world = fullWorld();
  world.terms = [{ ...TERM, isActive: false }, OLD_TERM];
  const calls = install(t, world);
  const body = await readPendingWork({ asOf: AS_OF });
  assert.equal(body.academicTerm, null);
  for (const row of body.students) {
    assert.deepEqual(row.workflowStatuses, [], row.fullName);
    assert.deepEqual(row.blockingSteps, [], row.fullName);
    assert.equal(row.currentTermAssignment, null, row.fullName);
  }
  assert.equal(byId(body.students)[s(31)].latestAssignment.groupNumber, 7);
  assert.deepEqual(body.items.map(keyOf).sort(), [
    `SLOT_CHANGE:${s(601)}`, `SLOT_CHANGE:${s(602)}`, `MANDATORY_REMOVAL:${s(611)}`, `MANDATORY_REMOVAL:${s(612)}`,
    `EXTRA_HOURS:${s(621)}`, `EXTRA_HOURS_PAYMENT:${s(622)}`, `EXTRA_HOURS_PAYMENT:${s(623)}`, `EXTRA_HOURS_PAYMENT:${s(626)}`,
    `EXIT_EXAM:${s(761)}`, `GRADUATION_PLAN:${s(781)}`,
  ].sort());
  assert.deepEqual(body.unlinkedItems.map(keyOf).sort(), [
    `SLOT_CHANGE:${s(603)}`, `MANDATORY_REMOVAL:${s(613)}`, `EXIT_EXAM:${s(762)}`, `GRADUATION_PLAN:${s(783)}`,
  ].sort());
  assert.deepEqual(byId(body.items)[s(601)].academicTerm, { id: s(900), name: 'Winter 2026' });
  for (const model of ['DraftSchedule', 'ScheduleActivity', 'SwapRequest']) {
    assert.deepEqual(readsOf(calls, model), [], model);
  }
  // Only the earlier-term queries ran: over every non-archived term, and payments with no term filter.
  const [slotQuery] = readsOf(calls, 'SlotChangeRequest');
  assert.deepEqual(slotQuery.filter.academicTerm.$in.map(String).sort(), [s(900), s(901)].sort());
  const [hoursQuery] = readsOf(calls, 'ExtraHoursRequest');
  assert.equal(hoursQuery.filter.$or[1].academicTerm, undefined);
});

// ---------- 9-10. Deleted and role-changed accounts; nothing lost or duplicated ----------
test('9: deleted and non-student accounts go to unlinkedItems with the real reference; role-changed students stay linked', async (t) => {
  install(t);
  const body = await readPendingWork({ asOf: AS_OF });
  const unlinked = byId(body.unlinkedItems);
  assert.deepEqual(Object.keys(unlinked).sort(), [s(603), s(613), s(762), s(783)].sort());
  assert.deepEqual([unlinked[s(603)].studentAccountId, unlinked[s(603)].unlinkedReason], [s(98), 'STUDENT_NOT_FOUND']);
  assert.deepEqual([unlinked[s(613)].studentAccountId, unlinked[s(613)].unlinkedReason], [s(11), 'NOT_A_STUDENT_ACCOUNT']);
  assert.deepEqual([unlinked[s(762)].studentAccountId, unlinked[s(762)].unlinkedReason, unlinked[s(762)].planId],
    [s(98), 'STUDENT_NOT_FOUND', s(782)]);
  assert.deepEqual([unlinked[s(783)].studentAccountId, unlinked[s(783)].unlinkedReason], [s(97), 'STUDENT_NOT_FOUND']);
  for (const item of body.unlinkedItems) {
    assert.equal(item.student, null);
    assert.equal(item.advisor, null);
  }
  // The request's own details are kept; no student details are invented.
  assert.deepEqual(unlinked[s(603)].course, { id: s(800), code: 'CSEN 501', name: 'Databases' });
  assert.equal(unlinked[s(603)].componentType, 'LECTURE');
  // A former normal student who is now advising keeps their open swap, linked to them.
  const eslam = byId(body.items)[s(705)];
  assert.equal(eslam.type, 'SWAP_REQUEST');
  assert.deepEqual(eslam.student, { id: s(25), fullName: 'Eslam Nabil', studentId: '55-0025', studentType: 'ADVISING', accountStatus: 'ACTIVE' });
});

test('10: every pending record appears exactly once across items and unlinkedItems', async (t) => {
  const calls = install(t);
  const body = await readPendingWork({ asOf: AS_OF });
  const all = [...body.items, ...body.unlinkedItems].map(keyOf);
  assert.equal(new Set(all).size, all.length, 'no duplicates');
  assert.deepEqual(all.sort(), [
    `SLOT_CHANGE:${s(601)}`, `SLOT_CHANGE:${s(602)}`, `SLOT_CHANGE:${s(603)}`,
    `MANDATORY_REMOVAL:${s(611)}`, `MANDATORY_REMOVAL:${s(612)}`, `MANDATORY_REMOVAL:${s(613)}`,
    `EXTRA_HOURS:${s(621)}`, `EXTRA_HOURS_PAYMENT:${s(622)}`, `EXTRA_HOURS_PAYMENT:${s(623)}`, `EXTRA_HOURS_PAYMENT:${s(626)}`,
    `EXIT_EXAM:${s(761)}`, `EXIT_EXAM:${s(762)}`, `GRADUATION_PLAN:${s(781)}`, `GRADUATION_PLAN:${s(783)}`,
    `SWAP_REQUEST:${s(701)}`, `SWAP_REQUEST:${s(705)}`,
  ].sort(), 'nothing pending is lost and nothing settled is shown');
  // The loader's $in and the extra $nin queries use the same id lists, so they never overlap.
  for (const model of ['SlotChangeRequest', 'MandatoryCourseRemovalRequest', 'ExtraHoursRequest']) {
    const [loaded, rest] = readsOf(calls, model);
    assert.deepEqual(loaded.filter.student.$in.map(String), rest.filter.student.$nin.map(String), model);
  }
  const [swapLoaded, swapRest] = readsOf(calls, 'SwapRequest');
  assert.deepEqual(swapLoaded.filter.$or[0].student.$in.map(String), swapRest.filter.student.$nin.map(String));
});

test('10b: a completed swap whose requester is now advising produces no item and no duplicate', async (t) => {
  const world = fullWorld();
  world.swaps.push(swap(706, A5._id, 507, 6, 1, { status: 'COMPLETED', closedAt: d(12), submittedAt: d(2), createdAt: d(2),
    completion: { completedBy: N1._id, requesterNewAssignment: { groupNumber: 3, tutorialNumber: 2 } } }));
  world.swaps = world.swaps.filter((row) => !same(row._id, oid(705))); // only one request per student and term may be open
  install(t, world);
  const body = await readPendingWork({ asOf: AS_OF });
  const all = [...body.items, ...body.unlinkedItems].map(keyOf);
  assert.equal(all.some((key) => key.endsWith(s(706))), false);
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(byId(body.students)[s(31)].workflowStatuses, ['SCHEDULE_ASSIGNED', 'SWAP_REQUEST_OPEN', 'SWAP_COMPLETED']);
});

// ---------- 11-12. Swaps and payments ----------
test('11: valid open swaps are items; stale open and completed swaps are statuses only, with no write', async (t) => {
  const world = fullWorld();
  const calls = install(t, world);
  const body = await readPendingWork({ asOf: AS_OF });
  const keys = new Set(body.items.map(keyOf));
  assert.ok(keys.has(`SWAP_REQUEST:${s(701)}`));
  assert.equal(keys.has(`SWAP_REQUEST:${s(704)}`), false, 'stale request');
  assert.equal(keys.has(`SWAP_REQUEST:${s(702)}`), false, 'completed request');
  assert.deepEqual(calls.writes, []);
  assert.equal(world.swaps.find((row) => same(row._id, oid(704))).status, 'OPEN', 'the stale record is untouched');
});

test('11b: a swap window that has closed makes an open request stale', async (t) => {
  const world = fullWorld();
  world.terms = [{ ...TERM, scheduleSwapEnd: new Date('2026-11-10T00:00:00Z') }, OLD_TERM];
  install(t, world);
  const body = await readPendingWork({ asOf: AS_OF });
  assert.equal(body.items.some((item) => item.type === 'SWAP_REQUEST'), false);
  assert.deepEqual(byId(body.students)[s(31)].workflowStatuses, ['SCHEDULE_ASSIGNED', 'SWAP_EXPIRED']);
});

test('12: payment items keep APPROVED with the real settlement status; settled requests give no item', async (t) => {
  install(t);
  const items = byId((await readPendingWork({ asOf: AS_OF })).items);
  assert.deepEqual([items[s(622)].status, items[s(622)].settlementStatus, items[s(622)].totalHours], ['APPROVED', 'AWAITING_PAYMENT_CHOICE', 2]);
  assert.deepEqual([items[s(623)].status, items[s(623)].settlementStatus], ['APPROVED', 'FAILED']);
  assert.deepEqual([items[s(626)].status, items[s(626)].settlementStatus], ['APPROVED', 'CANCELLED']);
  for (const settled of [624, 625, 627]) assert.equal(items[s(settled)], undefined, `request ${settled}`);
  for (const item of Object.values(items).filter((row) => row.type !== 'EXTRA_HOURS_PAYMENT')) {
    assert.equal(item.settlementStatus, null, keyOf(item));
  }
});

test('12b: an explicit AWAITING_PAYMENT_CHOICE charge and an open gateway checkout are still awaiting', async (t) => {
  const world = fullWorld();
  world.charges.push({ ...charge(658, 622, 'AWAITING_PAYMENT_CHOICE', 'PAY_NOW'),
    attempts: [{ method: 'GATEWAY', status: 'OPEN', startedAt: new Date(AS_OF.getTime() - 60000) }] });
  install(t, world);
  const body = await readPendingWork({ asOf: AS_OF });
  assert.equal(byId(body.items)[s(622)].settlementStatus, 'AWAITING_PAYMENT_CHOICE');
  assert.ok(byId(body.students)[s(21)].workflowStatuses.includes('AWAITING_PAYMENT_CHOICE'));
});

// ---------- 14-15. Read-only, errors, order, registration ----------
// Read limits (Commit 6): the active term and the term list are two AcademicTerm reads; slot
// changes, removals and extra hours add one earlier-term read to the loader and active-term reads.
test('14: the whole request is read-only and every read is lean; each collection is read a bounded number of times', async (t) => {
  const calls = install(t);
  const { res } = await asCoordinator();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.writes, []);
  for (const read of calls.reads.filter((entry) => entry.method !== 'findById')) {
    assert.ok(read.log.some(([name]) => name === 'lean'), `${read.model}.${read.method} is lean`);
  }
  const limits = {
    DraftSchedule: 1, ScheduleActivity: 1, ExitExamRequest: 1, GraduationPlan: 1, AcademicTerm: 2,
    ExtraHoursCharge: 2, SwapRequest: 2, StudentSchedule: 2,
    SlotChangeRequest: 3, MandatoryCourseRemovalRequest: 3, ExtraHoursRequest: 3,
  };
  for (const [model, limit] of Object.entries(limits)) assert.ok(readsOf(calls, model).length <= limit, `${model} <= ${limit}`);
});

test('14b: database connections stay disabled by the noDatabase guard', () => {
  assert.throws(() => mongoose.connect('mongodb://127.0.0.1:1/never'), /Database access is forbidden/);
});

test('15a: a failing read is passed to next(error) and no partial body is sent', async (t) => {
  for (const failOn of ['User', 'SwapRequest', 'GraduationPlan']) {
    await t.test(failOn, async (sub) => {
      install(sub, fullWorld(), { failOn });
      const res = response();
      let forwarded;
      await getPendingWorkHandler({ query: {} }, res, (error) => { forwarded = error; });
      assert.equal(forwarded?.message, `${failOn} read failed`);
      assert.equal(res.body, undefined);
    });
  }
});

test('15b: students are sorted by name and items oldest first', async (t) => {
  install(t);
  const body = await readPendingWork({ asOf: AS_OF });
  const names = body.students.map((row) => row.fullName);
  assert.deepEqual(names, [...names].sort((first, second) => first.localeCompare(second)));
  for (const list of [body.items, body.unlinkedItems]) {
    for (let index = 1; index < list.length; index += 1) {
      assert.ok(new Date(list[index - 1].submittedAt) <= new Date(list[index].submittedAt), keyOf(list[index]));
    }
  }
});

// Static check only: it reads server.js as text and proves the route is registered in the source,
// before the 404 and error handlers. It does not start the application (importing server.js would
// connect to the database), so it is not evidence that the server boots.
test('15c: server.js source registers /api/dashboard before the 404 and error handlers', () => {
  const source = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.match(source, /^import dashboardRoutes from '\.\/routes\/dashboardRoutes\.js';\r?$/m);
  const registration = source.indexOf("app.use('/api/dashboard', dashboardRoutes);");
  assert.ok(registration > 0, 'registration line present');
  assert.ok(registration < source.indexOf("res.status(404).json({ error: 'Not Found' })"), 'before the 404 handler');
  assert.equal(source.split("app.use('/api/dashboard'").length - 1, 1, 'registered once');
});

// ---------- H. Earlier-term requests (Commit 6) ----------
// Dashboard policy: pending staff requests are listed from inactive, non-archived terms only;
// unsettled payment choices from every earlier term (archived or deleted included); earlier-term
// swaps never. Statuses and blocking steps stay active-term only.
const ARCHIVED_TERM = { _id: oid(902), name: 'Spring 2026', isActive: false, isArchived: true, scheduleSwapEnd: new Date('2026-05-01T00:00:00Z') };
const DELETED_TERM = oid(903); // referenced by requests, but the term document no longer exists
const inTerm = (term) => ({ academicTerm: term?._id ?? term });

function historyWorld() {
  const world = fullWorld();
  world.terms.push(ARCHIVED_TERM);
  world.slotChanges.push(
    pending(1601, A1._id, COURSE_1._id, { ...inTerm(OLD_TERM), componentType: 'TUTORIAL', submittedAt: d(2, 8), updatedAt: d(2, 8) }), // H1
    pending(1602, A1._id, COURSE_2._id, { ...inTerm(ARCHIVED_TERM), componentType: 'LAB', submittedAt: d(2), updatedAt: d(2) }), // H2
    pending(1603, A1._id, COURSE_2._id, { ...inTerm(DELETED_TERM), componentType: 'LAB', submittedAt: d(2), updatedAt: d(2) }), // H4
    pending(1604, DELETED, COURSE_1._id, { ...inTerm(OLD_TERM), componentType: 'LECTURE', submittedAt: d(3, 8), updatedAt: d(3, 8) }), // H6
    pending(1605, A5._id, COURSE_2._id, { ...inTerm(OLD_TERM), componentType: 'TUTORIAL', submittedAt: d(4, 8), updatedAt: d(4, 8) }), // H6/H1
  );
  world.removals.push(
    pending(1611, A1._id, COURSE_2._id, { ...inTerm(OLD_TERM), createdAt: d(5, 8), updatedAt: d(5, 8) }), // H1
    pending(1612, A1._id, COURSE_1._id, { ...inTerm(ARCHIVED_TERM), createdAt: d(5), updatedAt: d(5) }), // H2
    pending(1613, STAFF._id, COURSE_1._id, { ...inTerm(OLD_TERM), createdAt: d(6, 8), updatedAt: d(6, 8) }), // H6
  );
  world.extraHours.push(
    hours(1621, A1._id, 'PENDING', { ...inTerm(OLD_TERM), createdAt: d(2, 7) }), // H1
    hours(1622, A1._id, 'PENDING', inTerm(ARCHIVED_TERM)), // H2
    hours(1623, A1._id, 'APPROVED', { ...inTerm(ARCHIVED_TERM), createdAt: d(3, 7) }), // H3: archived, no charge yet
    hours(1624, A4._id, 'APPROVED', { ...inTerm(OLD_TERM), createdAt: d(4, 7) }), // H3: gateway failed
    hours(1625, A4._id, 'APPROVED', { ...inTerm(OLD_TERM), isPaid: true, hoursActivated: true }), // H3: paid
    hours(1626, A3._id, 'APPROVED', { ...inTerm(OLD_TERM), hoursActivated: true }), // H3: deferred
    hours(1627, A3._id, 'APPROVED', inTerm(OLD_TERM)), // H3: deferral cancelled by staff (final)
    hours(1628, A4._id, 'APPROVED', { ...inTerm(OLD_TERM), createdAt: d(5, 7) }), // H3: gateway cancelled
    hours(1629, A1._id, 'APPROVED', { ...inTerm(DELETED_TERM), createdAt: d(6, 7) }), // H4: term deleted
    hours(1630, A2._id, 'APPROVED', { ...inTerm(OLD_TERM), createdAt: d(7, 7) }), // H7: inactive student
  );
  world.charges.push(
    charge(1654, 1624, 'FAILED', 'PAY_NOW'), charge(1655, 1625, 'PAID', 'PAY_NOW'),
    charge(1656, 1626, 'DEFERRED_TO_NEXT_INSTALLMENT', 'NEXT_INSTALLMENT'), charge(1657, 1627, 'CANCELLED', 'NEXT_INSTALLMENT'),
    charge(1658, 1628, 'CANCELLED', 'PAY_NOW'),
    charge(1699, 1698, 'PAID', 'PAY_NOW'), // belongs to no listed request: must never attach to another one
  );
  world.swaps.push(swap(1705, N2._id, 503, 4, 1, inTerm(OLD_TERM))); // H5: open, but in an earlier term
  return world;
}
const SUMMER = { id: s(901), name: 'Summer 2026' };
const SPRING_ARCHIVED = { id: s(902), name: 'Spring 2026' };

test('H1: pending staff requests from an inactive, non-archived term are listed with that term, without changing statuses', async (t) => {
  install(t, historyWorld());
  const body = await readPendingWork({ asOf: AS_OF });
  const items = byId(body.items);
  for (const [id, type] of [[1601, 'SLOT_CHANGE'], [1611, 'MANDATORY_REMOVAL'], [1621, 'EXTRA_HOURS'], [1605, 'SLOT_CHANGE']]) {
    assert.equal(items[s(id)].type, type, String(id));
    assert.equal(items[s(id)].status, 'PENDING', String(id));
    assert.deepEqual(items[s(id)].academicTerm, SUMMER, String(id));
  }
  assert.equal(items[s(1601)].actionBy, 'ADVISOR_OR_COORDINATOR');
  assert.equal(items[s(1611)].actionBy, 'COORDINATOR');
  assert.equal(items[s(1621)].actionBy, 'COORDINATOR');
  // Earlier-term requests never create current-term statuses or blockers.
  const rows = byId(body.students);
  assert.deepEqual(rows[s(25)].workflowStatuses, ['NOT_STARTED']);
  assert.deepEqual(rows[s(25)].blockingSteps, []);
  assert.deepEqual(rows[s(21)].workflowStatuses, ['READY_FOR_STUDENT_REVIEW', 'CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE']);
  assert.deepEqual(rows[s(21)].blockingSteps, ['CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE', 'SCHEDULE_INVALID']);
});

test('H2: pending staff requests from an archived term are excluded by dashboard policy', async (t) => {
  const calls = install(t, historyWorld());
  const body = await readPendingWork({ asOf: AS_OF });
  const keys = new Set([...body.items, ...body.unlinkedItems].map((item) => item.id));
  for (const id of [1602, 1612, 1622]) assert.equal(keys.has(s(id)), false, String(id));
  // The earlier-term staff queries name only inactive, non-archived terms.
  for (const model of ['SlotChangeRequest', 'MandatoryCourseRemovalRequest']) {
    const earlier = readsOf(calls, model)[2];
    assert.deepEqual(earlier.filter.academicTerm.$in.map(String), [s(901)], model);
  }
  assert.deepEqual(readsOf(calls, 'ExtraHoursRequest')[2].filter.$or[0].academicTerm.$in.map(String), [s(901)]);
});

test('H3: earlier and archived-term payments follow the settlement rules, and charges match their own request', async (t) => {
  install(t, historyWorld());
  const items = byId((await readPendingWork({ asOf: AS_OF })).items);
  assert.deepEqual([items[s(1623)].type, items[s(1623)].status, items[s(1623)].settlementStatus, items[s(1623)].academicTerm],
    ['EXTRA_HOURS_PAYMENT', 'APPROVED', 'AWAITING_PAYMENT_CHOICE', SPRING_ARCHIVED]);
  assert.deepEqual([items[s(1624)].settlementStatus, items[s(1624)].academicTerm], ['FAILED', SUMMER]);
  assert.deepEqual([items[s(1628)].settlementStatus, items[s(1628)].academicTerm], ['CANCELLED', SUMMER]);
  assert.equal(items[s(1624)].actionBy, 'STUDENT');
  for (const settled of [1625, 1626, 1627]) assert.equal(items[s(settled)], undefined, `request ${settled}`);
  // 1623 has no charge of its own; the unrelated PAID charge (request 1698) must not attach to it.
  assert.equal(items[s(1623)].settlementStatus, 'AWAITING_PAYMENT_CHOICE');
});

test('H4: a deleted term keeps its real id with no name on payments; staff requests in it are excluded', async (t) => {
  install(t, historyWorld());
  const body = await readPendingWork({ asOf: AS_OF });
  const items = byId(body.items);
  assert.deepEqual(items[s(1629)].academicTerm, { id: s(903), name: null });
  assert.equal(items[s(1629)].settlementStatus, 'AWAITING_PAYMENT_CHOICE');
  assert.equal([...body.items, ...body.unlinkedItems].some((item) => item.id === s(1603)), false);
});

test('H5: an open swap request from an earlier term is never listed', async (t) => {
  install(t, historyWorld());
  const body = await readPendingWork({ asOf: AS_OF });
  assert.equal([...body.items, ...body.unlinkedItems].some((item) => item.id === s(1705)), false);
  assert.deepEqual(byId(body.students)[s(32)].workflowStatuses, ['NO_SCHEDULE_YET']); // the earlier swap adds no status
});

test('H6: earlier-term requests are linked to the right account or reported unlinked, each exactly once', async (t) => {
  const calls = install(t, historyWorld());
  const body = await readPendingWork({ asOf: AS_OF });
  const all = [...body.items, ...body.unlinkedItems].map(keyOf);
  assert.equal(new Set(all).size, all.length, 'no duplicates');
  assert.deepEqual(all.sort(), [
    `SLOT_CHANGE:${s(601)}`, `SLOT_CHANGE:${s(602)}`, `SLOT_CHANGE:${s(603)}`,
    `MANDATORY_REMOVAL:${s(611)}`, `MANDATORY_REMOVAL:${s(612)}`, `MANDATORY_REMOVAL:${s(613)}`,
    `EXTRA_HOURS:${s(621)}`, `EXTRA_HOURS_PAYMENT:${s(622)}`, `EXTRA_HOURS_PAYMENT:${s(623)}`, `EXTRA_HOURS_PAYMENT:${s(626)}`,
    `EXIT_EXAM:${s(761)}`, `EXIT_EXAM:${s(762)}`, `GRADUATION_PLAN:${s(781)}`, `GRADUATION_PLAN:${s(783)}`,
    `SWAP_REQUEST:${s(701)}`, `SWAP_REQUEST:${s(705)}`,
    `SLOT_CHANGE:${s(1601)}`, `SLOT_CHANGE:${s(1604)}`, `SLOT_CHANGE:${s(1605)}`, `MANDATORY_REMOVAL:${s(1611)}`,
    `MANDATORY_REMOVAL:${s(1613)}`, `EXTRA_HOURS:${s(1621)}`, `EXTRA_HOURS_PAYMENT:${s(1623)}`, `EXTRA_HOURS_PAYMENT:${s(1624)}`,
    `EXTRA_HOURS_PAYMENT:${s(1628)}`, `EXTRA_HOURS_PAYMENT:${s(1629)}`, `EXTRA_HOURS_PAYMENT:${s(1630)}`,
  ].sort());
  const items = byId(body.items);
  const unlinked = byId(body.unlinkedItems);
  assert.equal(items[s(1601)].student.id, s(21)); // linked to the requesting student's own account
  assert.equal(items[s(1605)].student.id, s(25));
  assert.equal(items[s(1605)].student.studentType, 'ADVISING');
  assert.deepEqual([unlinked[s(1604)].studentAccountId, unlinked[s(1604)].unlinkedReason, unlinked[s(1604)].academicTerm],
    [s(98), 'STUDENT_NOT_FOUND', SUMMER]);
  assert.deepEqual([unlinked[s(1613)].studentAccountId, unlinked[s(1613)].unlinkedReason, unlinked[s(1613)].academicTerm],
    [s(11), 'NOT_A_STUDENT_ACCOUNT', SUMMER]);
  // Earlier-term queries never include the active term, so they cannot overlap the active-term reads.
  for (const model of ['SlotChangeRequest', 'MandatoryCourseRemovalRequest']) {
    assert.equal(readsOf(calls, model)[2].filter.academicTerm.$in.map(String).includes(s(900)), false, model);
  }
  const hoursQuery = readsOf(calls, 'ExtraHoursRequest')[2].filter;
  assert.equal(hoursQuery.$or[0].academicTerm.$in.map(String).includes(s(900)), false);
  assert.equal(String(hoursQuery.$or[1].academicTerm.$ne), s(900));
});

test('H7: an inactive student\'s earlier-term payment is listed and marked INACTIVE', async (t) => {
  install(t, historyWorld());
  const body = await readPendingWork({ asOf: AS_OF });
  const item = byId(body.items)[s(1630)];
  assert.equal(item.type, 'EXTRA_HOURS_PAYMENT');
  assert.deepEqual(item.academicTerm, SUMMER);
  assert.equal(item.student.accountStatus, 'INACTIVE');
  assert.deepEqual(byId(body.students)[s(22)].workflowStatuses, ['NOT_STARTED']);
});

test('H8: every item and unlinked item has academicTerm; null only for exit exams and graduation plans', async (t) => {
  install(t, historyWorld());
  const body = await readPendingWork({ asOf: AS_OF });
  for (const item of [...body.items, ...body.unlinkedItems]) {
    assert.ok(Object.hasOwn(item, 'academicTerm'), keyOf(item));
    const termless = ['EXIT_EXAM', 'GRADUATION_PLAN'].includes(item.type);
    assert.equal(item.academicTerm === null, termless, keyOf(item));
  }
  const items = byId(body.items);
  assert.deepEqual(items[s(601)].academicTerm, { id: s(900), name: 'Winter 2026' }); // active term, from the loader
  assert.deepEqual(items[s(701)].academicTerm, { id: s(900), name: 'Winter 2026' });
  assert.deepEqual(byId(body.unlinkedItems)[s(603)].academicTerm, { id: s(900), name: 'Winter 2026' });
});

test('H9: the earlier-term reads are read-only and lean', async (t) => {
  const world = historyWorld();
  const calls = install(t, world);
  const { res } = await asCoordinator();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.writes, []);
  for (const read of calls.reads.filter((entry) => entry.method !== 'findById')) {
    assert.ok(read.log.some(([name]) => name === 'lean'), `${read.model}.${read.method} is lean`);
  }
  assert.deepEqual(readsOf(calls, 'AcademicTerm').map((read) => read.method), ['findOne', 'find']);
  assert.equal(world.swaps.find((row) => same(row._id, oid(1705))).status, 'OPEN');
});

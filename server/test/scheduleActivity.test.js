import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import router from '../routes/scheduleActivityRoutes.js';
import { listScheduleActivityHandler } from '../controllers/scheduleActivityController.js';
import { scheduleActivityFilter, toActivityEntry } from '../controllers/scheduleActivityService.js';

// Run with: node --import ./test/noDatabase.js --test test/scheduleActivity.test.js
// #123 schedule activity history (read-only), #124 action and date filters, #125 search.
// Models are mocked with an in-memory evaluator for the filters the service sends; no database is used.

const SECRET = 'schedule-activity-test-secret';
const previousSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = SECRET;
after(() => {
  if (previousSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousSecret;
});

const oid = (n) => new mongoose.Types.ObjectId(String(n).padStart(24, '0'));
const STUDENT_A = { _id: oid(1), fullName: 'Shahd Reda', studentId: '49-5939', role: 'advising_student' };
const STUDENT_B = { _id: oid(2), fullName: 'Omar Hany', studentId: '61-1234', role: 'advising_student' };
const DELETED_STUDENT = oid(3);
// The advisor's account has since been renamed; history must keep the snapshot taken at the time.
const ADVISOR_ACCOUNT = { _id: oid(10), fullName: 'Dallal Renamed', email: 'new.address@guc.edu.eg', role: 'advisor' };
const USERS = [STUDENT_A, STUDENT_B, ADVISOR_ACCOUNT];
const TERM = oid(20);

const ADVISOR_SNAPSHOT = { user: oid(10), fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg', role: 'advisor' };
const COORDINATOR_SNAPSHOT = { user: oid(11), fullName: 'Marwa Ezzat', email: 'marwa.ezzat@guc.edu.eg', role: 'coordinator' };

const entry = (n, student, action, scheduleRevision, performedBy, createdAt, reason = null) => ({
  _id: oid(n), draft: oid(200 + n), student, academicTerm: TERM, action, scheduleRevision, performedBy, reason,
  createdAt: new Date(createdAt),
});
// Cairo is UTC+2 in November 2026.
const ENTRIES = [
  entry(101, STUDENT_A._id, 'PROCESSED', 4, ADVISOR_SNAPSHOT, '2026-11-10T08:00:00Z'), // Cairo 10 Nov 10:00
  entry(102, STUDENT_A._id, 'REOPENED', 5, COORDINATOR_SNAPSHOT, '2026-11-10T22:30:00Z', 'Makeup result changed'), // Cairo 11 Nov 00:30
  entry(103, STUDENT_B._id, 'PROCESSED', 2, COORDINATOR_SNAPSHOT, '2026-11-12T21:59:00Z'), // Cairo 12 Nov 23:59
  entry(104, STUDENT_B._id, 'REOPENED', 3, ADVISOR_SNAPSHOT, '2026-11-12T22:00:00Z', 'Wrong tutorial'), // Cairo 13 Nov 00:00
  entry(105, DELETED_STUDENT, 'PROCESSED', 1, ADVISOR_SNAPSHOT, '2026-11-09T10:00:00Z'), // Cairo 9 Nov 12:00
  entry(106, STUDENT_A._id, 'PROCESSED', 6, COORDINATOR_SNAPSHOT, '2026-11-12T21:59:00Z'), // same instant as 103
];
const order = (...numbers) => numbers.map((n) => String(oid(n)));
const ids = (res) => res.body.entries.map((row) => String(row._id));

// ---- in-memory query evaluation

const cairoDay = (date) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(date);
const valueAt = (row, path) => path.split('.').reduce((value, key) => value?.[key], row);

function dateCondition(row, condition) {
  const [[operator, [expression, day]]] = Object.entries(condition);
  const spec = expression.$dateToString;
  assert.equal(spec.timezone, 'Africa/Cairo');
  assert.equal(spec.format, '%Y-%m-%d');
  const rowDay = cairoDay(valueAt(row, spec.date.slice(1)));
  if (operator === '$gte') return rowDay >= day;
  if (operator === '$lte') return rowDay <= day;
  throw new Error(`Unsupported date operator ${operator}`);
}

function matches(row, filter = {}) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$and') return condition.every((part) => matches(row, part));
    if (key === '$or') return condition.some((part) => matches(row, part));
    if (key === '$expr') return condition.$and.every((part) => dateCondition(row, part));
    const value = valueAt(row, key);
    if (condition instanceof RegExp) return typeof value === 'string' && condition.test(value);
    if (condition && typeof condition === 'object' && '$in' in condition) {
      return condition.$in.some((item) => String(item) === String(value));
    }
    return String(value) === String(condition);
  });
}

const sortKey = (value) => (value instanceof Date ? value.getTime() : String(value));

// An awaitable query that records its chained calls and applies sort().
function fakeQuery(value, calls = [], failure = null) {
  let result = value;
  const chain = {
    select(...args) { calls.push(['select', ...args]); return chain; },
    lean(...args) { calls.push(['lean', ...args]); return chain; },
    session(...args) { calls.push(['session', ...args]); return chain; },
    sort(spec) {
      calls.push(['sort', spec]);
      result = [...result].sort((a, b) => {
        for (const [key, direction] of Object.entries(spec)) {
          const x = sortKey(a[key]); const y = sortKey(b[key]);
          if (x < y) return -direction;
          if (x > y) return direction;
        }
        return 0;
      });
      return chain;
    },
    then(resolve, reject) {
      return (failure ? Promise.reject(failure) : Promise.resolve(result)).then(resolve, reject);
    },
  };
  return chain;
}

const WRITE_METHODS = ['create', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate',
  'findByIdAndUpdate', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete', 'findByIdAndDelete', 'bulkWrite'];

function setup(t, { rows = ENTRIES, users = USERS, findError = null, userFindError = null, accounts = [] } = {}) {
  const calls = { find: [], findChain: [], userFind: [], userChain: [], distinct: [], writes: [] };
  t.mock.method(ScheduleActivity, 'find', (filter) => {
    calls.find.push(filter);
    return fakeQuery(rows.filter((row) => matches(row, filter)), calls.findChain, findError);
  });
  t.mock.method(User, 'distinct', async (field, filter) => {
    calls.distinct.push([field, filter]);
    return users.filter((user) => matches(user, filter)).map((user) => user[field]);
  });
  t.mock.method(User, 'find', (filter) => {
    calls.userFind.push(filter);
    return fakeQuery(users.filter((user) => matches(user, filter)), calls.userChain, userFindError);
  });
  t.mock.method(User, 'findById', (id) => fakeQuery(accounts.find((account) => String(account._id) === String(id)) ?? null));
  for (const model of [ScheduleActivity, User]) {
    for (const method of WRITE_METHODS) {
      if (typeof model[method] !== 'function') continue;
      t.mock.method(model, method, () => { calls.writes.push(`${model.modelName}.${method}`); throw new Error('Writes are forbidden'); });
    }
    t.mock.method(model.prototype, 'save', () => { calls.writes.push(`${model.modelName}.save`); throw new Error('Writes are forbidden'); });
  }
  return calls;
}

function response() {
  return { statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; } };
}

async function callRaw(handler, req) {
  const res = response();
  let nextError;
  await handler({ params: {}, query: {}, ...req }, res, (error) => { nextError = error; });
  return { res, nextError };
}

async function list(query = {}) {
  const { res, nextError } = await callRaw(listScheduleActivityHandler, { query });
  if (nextError) throw nextError;
  return res;
}

function expectInvalid(res, label) {
  assert.equal(res.statusCode, 400, label);
  assert.equal(res.body.code, 'INVALID_QUERY', label);
  assert.equal(typeof res.body.error, 'string', label);
}

// ---- routes, authentication and authorization

const routeLayer = () => router.stack.find((layer) => layer.route?.path === '/' && layer.route.methods.get);

const account = (n, role, overrides = {}) => ({ _id: oid(n), role, isActive: true, tokenVersion: 0, fullName: `User ${n}`, ...overrides });
const tokenFor = (user) => jwt.sign({ sub: String(user._id), ver: 0 }, SECRET);

// Runs the real middleware chain of GET / in order, stopping where a layer answers.
async function runRoute(headers = {}, query = {}) {
  const req = { query, params: {}, get: (name) => headers[name.toLowerCase()] };
  const res = response();
  for (const { handle } of routeLayer().route.stack) {
    let proceed = false;
    let failure;
    await handle(req, res, (error) => { proceed = true; failure = error; });
    if (failure) throw failure;
    if (!proceed) return res;
  }
  return res;
}

test('routes: only GET / is registered; there are no write routes', () => {
  const routes = router.stack.filter((layer) => layer.route);
  assert.equal(routes.length, 1);
  assert.equal(routes[0].route.path, '/');
  assert.deepEqual(Object.keys(routes[0].route.methods).filter((method) => routes[0].route.methods[method]), ['get']);
});

test('routes: Coordinators and Administrators pass the role check; Advisors, students and other staff are refused', () => {
  const roleCheck = routeLayer().route.stack[1].handle;
  for (const [role, allowed] of [['coordinator', true], ['administrator', true], ['advisor', false],
    ['advising_student', false], ['normal_student', false], ['staff', false]]) {
    let passed = false;
    const res = response();
    roleCheck({ user: { role } }, res, () => { passed = true; });
    assert.equal(passed, allowed, role);
    if (!allowed) assert.equal(res.statusCode, 403, role);
  }
});

test('#123 full route: a signed-in Coordinator and Administrator both get the global history', async (t) => {
  const coordinator = account(30, 'coordinator');
  const administrator = account(31, 'administrator');
  setup(t, { accounts: [coordinator, administrator] });
  for (const user of [coordinator, administrator]) {
    const res = await runRoute({ authorization: `Bearer ${tokenFor(user)}` });
    assert.equal(res.statusCode, 200, user.role);
    assert.deepEqual(ids(res), order(104, 106, 103, 102, 101, 105), user.role);
  }
});

test('full route: Advisors and both student roles get 403 and no history is read', async (t) => {
  const users = [account(32, 'advisor'), account(33, 'advising_student'), account(34, 'normal_student')];
  const calls = setup(t, { accounts: users });
  for (const user of users) {
    const res = await runRoute({ authorization: `Bearer ${tokenFor(user)}` });
    assert.equal(res.statusCode, 403, user.role);
    assert.equal(res.body.entries, undefined, user.role);
  }
  assert.equal(calls.find.length, 0);
});

test('full route: a missing or invalid token gives 401 and a deactivated Coordinator 403, before any read', async (t) => {
  const inactive = account(35, 'coordinator', { isActive: false });
  const calls = setup(t, { accounts: [inactive] });
  assert.equal((await runRoute()).statusCode, 401);
  assert.equal((await runRoute({ authorization: 'Bearer not-a-token' })).statusCode, 401);
  assert.equal((await runRoute({ authorization: `Bearer ${jwt.sign({ sub: String(oid(35)), ver: 0 }, 'wrong-secret')}` })).statusCode, 401);
  assert.equal((await runRoute({ authorization: `Bearer ${tokenFor(account(36, 'coordinator'))}` })).statusCode, 401, 'unknown account');
  assert.equal((await runRoute({ authorization: `Bearer ${tokenFor(inactive)}` })).statusCode, 403);
  assert.equal(calls.find.length, 0);
});

// ---- #123 history

test('#123 global history: every entry newest first, equal times ordered by the newest _id', async (t) => {
  const calls = setup(t);
  const res = await list();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body), ['entries']);
  assert.deepEqual(ids(res), order(104, 106, 103, 102, 101, 105));
  assert.deepEqual(calls.find, [{}]);
  assert.deepEqual(calls.findChain.find((row) => row[0] === 'sort'), ['sort', { createdAt: -1, _id: -1 }]);
  assert.ok(calls.findChain.some((row) => row[0] === 'lean'));
});

test('#123 each entry matches the frontend contract exactly, with version from scheduleRevision and at from createdAt', async (t) => {
  setup(t);
  const res = await list();
  const reopened = res.body.entries[0];
  assert.deepEqual(reopened, {
    _id: oid(104),
    student: { _id: STUDENT_B._id, fullName: 'Omar Hany', studentId: '61-1234' },
    action: 'REOPENED',
    version: 3,
    staff: { fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg', role: 'advisor' },
    at: new Date('2026-11-12T22:00:00Z'),
    reason: 'Wrong tutorial',
  });
  const processed = res.body.entries.find((row) => String(row._id) === String(oid(103)));
  assert.equal(processed.version, 2);
  assert.equal(processed.reason, null);
  assert.deepEqual(processed.at, new Date('2026-11-12T21:59:00Z'));
  // The frontend adapter (client/src/services/activityService.js) reads student.id ?? student._id after JSON.
  const json = JSON.parse(JSON.stringify(res.body));
  assert.equal(String(json.entries[0].student.id ?? json.entries[0].student._id), String(STUDENT_B._id));
  assert.equal(json.entries[0].at, '2026-11-12T22:00:00.000Z');
  for (const row of json.entries) {
    for (const hidden of ['draft', 'academicTerm', 'scheduleRevision', 'performedBy', 'createdAt']) {
      assert.equal(hidden in row, false, hidden);
    }
    assert.equal('user' in row.staff, false);
  }
});

test("#123 one student's history is selected by the student's account ID", async (t) => {
  const calls = setup(t);
  const res = await list({ studentId: String(STUDENT_A._id) });
  assert.deepEqual(ids(res), order(106, 102, 101));
  assert.ok(calls.find[0].student instanceof mongoose.Types.ObjectId);
  assert.equal(String(calls.find[0].student), String(STUDENT_A._id));
  assert.deepEqual(ids(await list({ studentId: String(oid(99)) })), []);
});

test('#123 the staff snapshot is returned as stored, with its lowercase role, not the current account', async (t) => {
  const calls = setup(t);
  const res = await list();
  const byAdvisor = res.body.entries.filter((row) => row.staff.email === ADVISOR_SNAPSHOT.email);
  assert.deepEqual(byAdvisor.map((row) => String(row._id)), order(104, 101, 105));
  for (const row of byAdvisor) assert.deepEqual(row.staff, { fullName: 'Dallal Abdelaziz', email: 'dallal.abdelaziz@guc.edu.eg', role: 'advisor' });
  assert.equal(res.body.entries.find((row) => String(row._id) === String(oid(106))).staff.role, 'coordinator');
  assert.ok(res.body.entries.every((row) => row.staff.fullName !== ADVISOR_ACCOUNT.fullName));
  // Staff accounts are never looked up.
  assert.ok(!calls.userFind[0]._id.$in.includes(String(oid(10))));
  assert.ok(!calls.userFind[0]._id.$in.includes(String(oid(11))));
});

test('#123 an entry whose student account was deleted is kept, with a null name and student ID', async (t) => {
  setup(t);
  const res = await list();
  const orphan = res.body.entries.find((row) => String(row._id) === String(oid(105)));
  assert.deepEqual(orphan.student, { _id: DELETED_STUDENT, fullName: null, studentId: null });
  assert.equal(orphan.action, 'PROCESSED');
  assert.deepEqual(toActivityEntry(ENTRIES[4]).student, { _id: DELETED_STUDENT, fullName: null, studentId: null });
});

test('#123 students are read once, only for the listed entries, and not at all when nothing matches', async (t) => {
  const calls = setup(t);
  await list();
  assert.equal(calls.userFind.length, 1);
  assert.deepEqual([...calls.userFind[0]._id.$in].sort(), [String(STUDENT_A._id), String(STUDENT_B._id), String(DELETED_STUDENT)].sort());
  assert.deepEqual(calls.userChain.find((row) => row[0] === 'select'), ['select', 'fullName studentId']);
  await list({ studentId: String(STUDENT_B._id) });
  assert.deepEqual(calls.userFind[1]._id.$in, [String(STUDENT_B._id)]);
  const empty = await list({ search: 'nobody-matches-this' });
  assert.deepEqual(empty.body, { entries: [] });
  assert.equal(calls.userFind.length, 2);
});

// ---- #124 action and date filters

test('#124 filter by action: PROCESSED or REOPENED', async (t) => {
  setup(t);
  assert.deepEqual(ids(await list({ action: 'PROCESSED' })), order(106, 103, 101, 105));
  assert.deepEqual(ids(await list({ action: 'REOPENED' })), order(104, 102));
});

test('#124 the date range is inclusive and counts Cairo calendar days, not UTC days', async (t) => {
  setup(t);
  // 102 is 10 Nov in UTC but 11 Nov in Cairo.
  assert.deepEqual(ids(await list({ fromDate: '2026-11-11' })), order(104, 106, 103, 102));
  assert.deepEqual(ids(await list({ toDate: '2026-11-10' })), order(101, 105));
  // 103/106 are 23:59 on 12 Nov in Cairo (included); 104 is 00:00 on 13 Nov (excluded).
  assert.deepEqual(ids(await list({ fromDate: '2026-11-12', toDate: '2026-11-12' })), order(106, 103));
  assert.deepEqual(ids(await list({ fromDate: '2026-11-13', toDate: '2026-11-13' })), order(104));
  assert.deepEqual(ids(await list({ fromDate: '2026-11-09', toDate: '2026-11-10' })), order(101, 105));
  assert.deepEqual(ids(await list({ fromDate: '2026-12-01' })), []);
});

test('#124 the date filter compares createdAt as an Africa/Cairo calendar day', async () => {
  const day = { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Africa/Cairo' } };
  assert.deepEqual(await scheduleActivityFilter({ fromDate: '2026-11-01', toDate: '2026-11-30' }),
    { $expr: { $and: [{ $gte: [day, '2026-11-01'] }, { $lte: [day, '2026-11-30'] }] } });
  assert.deepEqual(await scheduleActivityFilter({ toDate: '2026-11-30' }), { $expr: { $and: [{ $lte: [day, '2026-11-30'] }] } });
  assert.deepEqual(await scheduleActivityFilter({}), {});
});

// ---- #125 search

test('#125 search by student number (student ID)', async (t) => {
  const calls = setup(t);
  assert.deepEqual(ids(await list({ search: '49-5939' })), order(106, 102, 101));
  assert.deepEqual(ids(await list({ search: '61-12' })), order(104, 103));
  assert.equal(calls.distinct[0][0], '_id');
  assert.ok(calls.distinct[0][1].studentId instanceof RegExp);
});

test('#125 search by staff name or GUC email, case-insensitively', async (t) => {
  setup(t);
  assert.deepEqual(ids(await list({ search: 'marwa' })), order(106, 103, 102));
  assert.deepEqual(ids(await list({ search: 'EZZAT' })), order(106, 103, 102));
  assert.deepEqual(ids(await list({ search: 'DALLAL.ABDELAZIZ@GUC.EDU.EG' })), order(104, 101, 105));
  assert.deepEqual(ids(await list({ search: '@guc.edu.eg' })), order(104, 106, 103, 102, 101, 105));
  assert.deepEqual(ids(await list({ search: '  Marwa Ezzat  ' })), order(106, 103, 102), 'surrounding spaces are trimmed');
});

test('#125 search is literal text and matches neither student names nor current staff account details', async (t) => {
  const calls = setup(t);
  assert.deepEqual(ids(await list({ search: '49.5939' })), [], '"." is not a wildcard');
  assert.equal(calls.distinct[0][1].studentId.source, '49\\.5939');
  assert.deepEqual(ids(await list({ search: '(' })), [], 'regex characters are safe');
  assert.deepEqual(ids(await list({ search: 'Shahd' })), [], 'student names are not part of #125');
  assert.deepEqual(ids(await list({ search: 'Renamed' })), [], 'current staff names are not searched');
  assert.deepEqual(ids(await list({ search: 'new.address' })), [], 'current staff emails are not searched');
});

// ---- combined filters

test('#124/#125 student, action and date filters combine', async (t) => {
  setup(t);
  assert.deepEqual(ids(await list({ studentId: String(STUDENT_A._id), action: 'PROCESSED', fromDate: '2026-11-10', toDate: '2026-11-12' })), order(106, 101));
  assert.deepEqual(ids(await list({ studentId: String(STUDENT_A._id), action: 'REOPENED', toDate: '2026-11-10' })), []);
});

test('#124/#125 search combines with action, student and dates', async (t) => {
  setup(t);
  assert.deepEqual(ids(await list({ search: 'marwa', action: 'REOPENED' })), order(102));
  assert.deepEqual(ids(await list({ studentId: String(STUDENT_B._id), search: 'dallal' })), order(104));
  assert.deepEqual(ids(await list({ search: '49-5939', fromDate: '2026-11-11' })), order(106, 102));
  assert.deepEqual(ids(await list({ search: 'dallal', action: 'PROCESSED', toDate: '2026-11-09' })), order(105));
});

test('empty filter values mean "no filter"', async (t) => {
  setup(t);
  const res = await list({ studentId: '', action: '', fromDate: '', toDate: '', search: '' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(ids(res), order(104, 106, 103, 102, 101, 105));
});

// ---- validation

test('invalid dates are refused with 400 INVALID_QUERY before any read', async (t) => {
  const calls = setup(t);
  for (const value of ['2026-2-01', '2026-02-30', '2026-02-29', '2026-13-01', '2026-00-10', '13/11/2026', '20261113',
    '2026-11-13T00:00:00Z', ' 2026-11-13', 'yesterday', ['2026-11-01', '2026-11-02']]) {
    expectInvalid(await list({ fromDate: value }), `fromDate ${value}`);
    expectInvalid(await list({ toDate: value }), `toDate ${value}`);
  }
  assert.equal(calls.find.length, 0);
});

test('a reversed date range is refused; a one-day range and a real leap day are accepted', async (t) => {
  const calls = setup(t);
  const res = await list({ fromDate: '2026-11-13', toDate: '2026-11-12' });
  expectInvalid(res, 'reversed');
  assert.match(res.body.error, /fromDate must be on or before toDate/);
  assert.equal(calls.find.length, 0);
  assert.equal((await list({ fromDate: '2026-11-12', toDate: '2026-11-12' })).statusCode, 200);
  assert.equal((await list({ fromDate: '2028-02-29' })).statusCode, 200);
});

test('only PROCESSED and REOPENED are accepted as actions, exactly as written', async (t) => {
  const calls = setup(t);
  for (const value of ['processed', 'Processed', 'REOPEN', 'DRAFT_SAVED', 'READY_FOR_REVIEW', 'DELETED', ['PROCESSED', 'REOPENED']]) {
    expectInvalid(await list({ action: value }), `action ${value}`);
  }
  assert.equal(calls.find.length, 0);
});

test('studentId must be an account ID, not a student number or other text', async (t) => {
  const calls = setup(t);
  for (const value of ['abc', '49-5939', 'z'.repeat(24), '0'.repeat(23), '0'.repeat(25), [String(STUDENT_A._id)]]) {
    expectInvalid(await list({ studentId: value }), `studentId ${value}`);
  }
  assert.equal(calls.find.length, 0);
});

test('unknown query parameters and an over-long search are refused', async (t) => {
  const calls = setup(t);
  for (const query of [{ page: '1' }, { limit: '10' }, { status: 'PROCESSED' }, { staffEmail: 'marwa.ezzat@guc.edu.eg' },
    { studentNumber: '49-5939' }, { search: 'x'.repeat(101) }, { search: ['a', 'b'] }]) {
    expectInvalid(await list(query), JSON.stringify(query));
  }
  assert.equal(calls.find.length, 0);
  assert.equal((await list({ search: 'x'.repeat(100) })).statusCode, 200);
});

test('the service itself refuses an invalid studentId or action when called directly', async () => {
  const invalid = (error) => error.status === 400 && error.code === 'INVALID_QUERY';
  await assert.rejects(scheduleActivityFilter({ studentId: 'not-an-id' }), invalid);
  await assert.rejects(scheduleActivityFilter({ action: 'DRAFT_SAVED' }), invalid);
});

// ---- read-only behaviour and errors

test('read-only: no write is ever attempted and stored entries are left unchanged', async (t) => {
  const calls = setup(t);
  const before = JSON.stringify(ENTRIES);
  await list();
  await list({ studentId: String(STUDENT_A._id) });
  await list({ action: 'REOPENED', fromDate: '2026-11-10', toDate: '2026-11-13' });
  await list({ search: 'marwa' });
  await list({ fromDate: '2026-11-13', toDate: '2026-11-12' });
  assert.deepEqual(calls.writes, []);
  assert.equal(JSON.stringify(ENTRIES), before);
  assert.equal(calls.find.length, 4);
});

test('a failed history read goes to the error handler and sends no response', async (t) => {
  const failure = new Error('read failed');
  setup(t, { findError: failure });
  const { res, nextError } = await callRaw(listScheduleActivityHandler, { query: {} });
  assert.equal(nextError, failure);
  assert.equal(res.body, undefined);
});

test('a failed student lookup goes to the error handler and sends no response', async (t) => {
  const failure = new Error('user read failed');
  setup(t, { userFindError: failure });
  const { res, nextError } = await callRaw(listScheduleActivityHandler, { query: {} });
  assert.equal(nextError, failure);
  assert.equal(res.body, undefined);
});

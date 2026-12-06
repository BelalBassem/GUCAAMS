import test from 'node:test';
import assert from 'node:assert/strict';
import { requireLostFoundStaff, requireLostFoundViewer } from '../middleware/lostFoundMiddleware.js';
import { getLostFoundAccess } from '../controllers/lostFoundAccessController.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import lostFoundRoutes from '../routes/lostFoundRoutes.js';
import { LOST_FOUND_WORKERS, LOST_FOUND_BUILDINGS, RETENTION_YEARS, categoryOptions } from '../config/lostFound.js';

// Run with: npm run test:lost-found (database disabled by test/noDatabase.js)
// Lost & Found Hub (Sprint 3): building access middleware and GET /api/lost-found/me, per role.

const user = (role, overrides = {}) => ({ role, isActive: true, email: 'someone.else@guc.edu.eg', ...overrides });
const worker = (building, overrides = {}) => user('staff', { email: LOST_FOUND_WORKERS[building], ...overrides });
const student = (overrides = {}) => user('normal_student', { studentId: '61-2436', ...overrides });

function fakeResponse() {
  return {
    statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}
function run(middleware, reqUser) {
  const req = { user: reqUser };
  const res = fakeResponse();
  let nextCalled = false;
  middleware(req, res, () => { nextCalled = true; });
  return { req, res, nextCalled };
}
const access = (reqUser) => run(getLostFoundAccess, reqUser).res.body;
const NO_PERMISSIONS = { canBrowse: false, canClaim: false, canRegister: false, canDecide: false, inventoryBuildings: [] };

// ---- Routes

test('every Lost & Found route requires authentication, and GET /me is mounted', () => {
  assert.equal(lostFoundRoutes.stack[0].handle, requireAuth);
  const me = lostFoundRoutes.stack.find((layer) => layer.route?.path === '/me');
  assert.ok(me?.route.methods.get);
  assert.equal(me.route.stack.at(-1).handle, getLostFoundAccess);
});

// ---- requireLostFoundStaff

test('each of the four workers may manage only their own building', () => {
  for (const building of LOST_FOUND_BUILDINGS) {
    const { req, res, nextCalled } = run(requireLostFoundStaff, worker(building));
    assert.equal(nextCalled, true, building);
    assert.equal(req.lostFoundBuilding, building);
    assert.equal(res.body, undefined);
  }
});

test('coordinators, advisors, administrators, students and unlisted staff get 403 NOT_LOST_FOUND_STAFF', () => {
  const refused = [user('coordinator'), user('advisor'), user('administrator'), student(), user('advising_student'), user('staff'),
    user('advisor', { email: LOST_FOUND_WORKERS.A }), user('coordinator', { email: LOST_FOUND_WORKERS.B })];
  for (const reqUser of refused) {
    const { req, res, nextCalled } = run(requireLostFoundStaff, reqUser);
    assert.equal(nextCalled, false, reqUser.role);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'NOT_LOST_FOUND_STAFF');
    assert.equal(req.lostFoundBuilding, undefined);
  }
});

test('a deactivated worker loses staff access immediately', () => {
  const { res, nextCalled } = run(requireLostFoundStaff, worker('C', { isActive: false }));
  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 403);
});

test('worker emails match case- and whitespace-insensitively', () => {
  const { req, nextCalled } = run(requireLostFoundStaff, worker('D', { email: `  ${LOST_FOUND_WORKERS.D.toUpperCase()} ` }));
  assert.equal(nextCalled, true);
  assert.equal(req.lostFoundBuilding, 'D');
});

test('both middlewares answer 401 without a signed-in user', () => {
  for (const middleware of [requireLostFoundStaff, requireLostFoundViewer]) {
    const { res, nextCalled } = run(middleware, undefined);
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  }
});

// ---- requireLostFoundViewer

test('a coordinator may view all four buildings; a worker only their own', () => {
  assert.deepEqual(run(requireLostFoundViewer, user('coordinator')).req.lostFoundBuildings, ['A', 'B', 'C', 'D']);
  assert.deepEqual(run(requireLostFoundViewer, worker('B')).req.lostFoundBuildings, ['B']);
});

test('everyone else, and inactive coordinators or workers, get 403 FORBIDDEN from the viewer check', () => {
  const refused = [user('advisor'), user('administrator'), student(), user('staff'),
    user('coordinator', { isActive: false }), worker('A', { isActive: false })];
  for (const reqUser of refused) {
    const { res, nextCalled } = run(requireLostFoundViewer, reqUser);
    assert.equal(nextCalled, false, reqUser.role);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'FORBIDDEN');
  }
});

// ---- GET /me

test('/me returns the agreed shape with buildings, categories and retention years', () => {
  const body = access(student());
  assert.deepEqual(Object.keys(body), ['staffAssignment', 'permissions', 'buildings', 'categories', 'retentionYears']);
  assert.deepEqual(Object.keys(body.permissions), ['canBrowse', 'canClaim', 'canRegister', 'canDecide', 'inventoryBuildings']);
  assert.deepEqual(body.buildings, LOST_FOUND_BUILDINGS);
  assert.deepEqual(body.categories, categoryOptions());
  assert.equal(body.retentionYears, RETENTION_YEARS);
});

test('/me: students browse, and claim only with a valid student ID', () => {
  for (const role of ['normal_student', 'advising_student']) {
    const body = access(student({ role }));
    assert.equal(body.staffAssignment, null, role);
    assert.deepEqual(body.permissions, { ...NO_PERMISSIONS, canBrowse: true, canClaim: true }, role);
  }
  for (const studentId of [undefined, null, '', '612436', 'abc']) {
    assert.deepEqual(access(student({ studentId })).permissions, { ...NO_PERMISSIONS, canBrowse: true }, String(studentId));
  }
});

test('/me: a worker registers and decides for their building only, and cannot browse or claim', () => {
  for (const building of LOST_FOUND_BUILDINGS) {
    const body = access(worker(building));
    assert.deepEqual(body.staffAssignment, { building });
    assert.deepEqual(body.permissions, { ...NO_PERMISSIONS, canRegister: true, canDecide: true, inventoryBuildings: [building] });
  }
});

test('/me: a coordinator is read-only across all four buildings', () => {
  const body = access(user('coordinator'));
  assert.equal(body.staffAssignment, null);
  assert.deepEqual(body.permissions, { ...NO_PERMISSIONS, inventoryBuildings: ['A', 'B', 'C', 'D'] });
});

test('/me: advisors, administrators, unlisted staff, workers with another role and inactive accounts get no permissions', () => {
  const none = [user('advisor'), user('administrator'), user('staff'), user('advisor', { email: LOST_FOUND_WORKERS.A }),
    worker('A', { isActive: false }), user('coordinator', { isActive: false }), student({ isActive: false })];
  for (const reqUser of none) {
    const body = access(reqUser);
    assert.equal(body.staffAssignment, null, reqUser.role);
    assert.deepEqual(body.permissions, NO_PERMISSIONS, reqUser.role);
  }
});

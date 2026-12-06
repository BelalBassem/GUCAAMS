import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOST_FOUND_BUILDINGS, LOST_FOUND_STAFF_ROLE, LOST_FOUND_WORKERS, LOST_ITEM_CATEGORIES, LOST_ITEM_CATEGORY_VALUES,
  LOST_ITEM_CLAIM_RESOLUTIONS, LOST_ITEM_CLAIM_STATUSES, LOST_ITEM_STATUSES, RETENTION_YEARS,
  assertWorkerConfiguration, assignedBuildingOf, cairoDay, canManageBuilding, canViewBuilding, categoryLabel,
  categoryOptions, isDateOnly, isLostFoundBuilding, isWithinRetention, retainedFilter, retentionDeadline, viewableBuildings,
} from '../config/lostFound.js';

// Run with: npm run test:lost-found (database disabled by test/noDatabase.js)
// Lost & Found Hub (Sprint 3): configuration, five-year retention, date-only values and fixed-worker access.

const worker = (building, overrides = {}) => ({
  fullName: 'Any Name', email: LOST_FOUND_WORKERS[building], role: 'staff', isActive: true, ...overrides,
});
const account = (role, overrides = {}) => ({ fullName: 'Someone', email: `someone.${role}@guc.edu.eg`, role, isActive: true, ...overrides });

// ---- Buildings, categories and statuses

test('exactly buildings A, B, C and D are supported', () => {
  assert.deepEqual(LOST_FOUND_BUILDINGS, ['A', 'B', 'C', 'D']);
  assert.ok(Object.isFrozen(LOST_FOUND_BUILDINGS));
  for (const building of ['A', 'B', 'C', 'D']) assert.equal(isLostFoundBuilding(building), true);
  for (const value of ['E', 'a', '', null, undefined, 1]) assert.equal(isLostFoundBuilding(value), false);
});

test('the nine agreed categories have stable values and frontend labels', () => {
  assert.deepEqual(LOST_ITEM_CATEGORY_VALUES, [
    'ELECTRONICS', 'BAGS', 'CLOTHING', 'ID_DOCUMENTS', 'KEYS', 'BOOKS_STATIONERY', 'ACCESSORIES', 'BOTTLES_CONTAINERS', 'OTHER',
  ]);
  assert.ok(Object.isFrozen(LOST_ITEM_CATEGORIES));
  assert.equal(categoryLabel('ID_DOCUMENTS'), 'ID cards & documents');
  assert.equal(categoryLabel('BOOKS_STATIONERY'), 'Books & stationery');
  assert.equal(categoryLabel('BOTTLES_CONTAINERS'), 'Bottles & containers');
  assert.equal(categoryLabel('UNKNOWN'), null);
  const options = categoryOptions();
  assert.equal(options.length, 9);
  assert.deepEqual(options[0], { value: 'ELECTRONICS', label: 'Electronics' });
  assert.deepEqual(options.at(-1), { value: 'OTHER', label: 'Other' });
});

test('items are only FOUND or CLAIMED; there is no EXPIRED status', () => {
  assert.deepEqual(LOST_ITEM_STATUSES, ['FOUND', 'CLAIMED']);
  assert.ok(!LOST_ITEM_STATUSES.includes('EXPIRED'));
  assert.deepEqual(LOST_ITEM_CLAIM_STATUSES, ['PENDING', 'ACCEPTED', 'REJECTED']);
  assert.ok(!LOST_ITEM_CLAIM_STATUSES.includes('EXPIRED'));
  assert.deepEqual(LOST_ITEM_CLAIM_RESOLUTIONS, ['STAFF_DECISION', 'ITEM_CLAIMED_BY_ANOTHER']);
});

// ---- Five-year retention

test('retention ends exactly five calendar years after dateReceived', () => {
  assert.equal(RETENTION_YEARS, 5);
  assert.equal(retentionDeadline(new Date('2026-12-06T10:15:30.123Z')).toISOString(), '2031-12-06T10:15:30.123Z');
  assert.equal(retentionDeadline('2027-06-15T00:00:00.000Z').toISOString(), '2032-06-15T00:00:00.000Z');
});

test('an item received on 29 February is retained until 1 March five years later', () => {
  assert.equal(retentionDeadline(new Date('2028-02-29T12:00:00.000Z')).toISOString(), '2033-03-01T12:00:00.000Z');
});

test('retentionDeadline does not change its input and rejects invalid dates', () => {
  const received = new Date('2026-12-06T10:00:00.000Z');
  retentionDeadline(received);
  assert.equal(received.toISOString(), '2026-12-06T10:00:00.000Z');
  assert.throws(() => retentionDeadline('not a date'), TypeError);
  assert.throws(() => retentionDeadline(undefined), TypeError);
});

test('a record is retained until, but not at or after, its deadline', () => {
  const deadline = new Date('2031-01-01T00:00:00.000Z');
  assert.equal(isWithinRetention(deadline, new Date('2030-12-31T23:59:59.999Z')), true);
  assert.equal(isWithinRetention(deadline, new Date('2031-01-01T00:00:00.000Z')), false);
  assert.equal(isWithinRetention(deadline, new Date('2031-01-01T00:00:00.001Z')), false);
  assert.equal(isWithinRetention('2031-01-01T00:00:00.000Z', new Date('2030-06-01T00:00:00.000Z')), true);
});

test('a missing or invalid deadline counts as expired', () => {
  const now = new Date('2026-12-06T00:00:00.000Z');
  for (const value of [null, undefined, '', 'garbage']) assert.equal(isWithinRetention(value, now), false);
});

test('retainedFilter hides records whose deadline has passed', () => {
  const now = new Date('2026-12-06T08:00:00.000Z');
  const filter = retainedFilter(now);
  assert.deepEqual(filter, { retainUntil: { $gt: now } });
  assert.ok(filter.retainUntil.$gt instanceof Date);
  assert.notEqual(filter.retainUntil.$gt, now); // a copy, so later changes to now cannot alter the query
});

// ---- Date-only values and Cairo days

test('isDateOnly accepts real YYYY-MM-DD dates only', () => {
  for (const value of ['2026-12-06', '2028-02-29', '2027-01-01']) assert.equal(isDateOnly(value), true);
  for (const value of ['2027-02-29', '2026-13-01', '2026-12-32', '2026-12-6', '2026-12-06T00:00:00Z', ' 2026-12-06', 20261206, null, undefined]) {
    assert.equal(isDateOnly(value), false, String(value));
  }
});

test('cairoDay uses the Cairo calendar day at midnight boundaries', () => {
  assert.equal(cairoDay(new Date('2026-12-05T21:59:59.999Z')), '2026-12-05');
  assert.equal(cairoDay(new Date('2026-12-05T22:00:00.000Z')), '2026-12-06');
  assert.equal(cairoDay(new Date('2026-12-06T21:59:59.999Z')), '2026-12-06');
});

// ---- The four fixed workers

test('the four fixed workers are identified by account email, one per building', () => {
  assert.equal(LOST_FOUND_STAFF_ROLE, 'staff');
  assert.deepEqual({ ...LOST_FOUND_WORKERS }, {
    A: 'hisham.fouad@guc.edu.eg',
    B: 'walid.saber@guc.edu.eg',
    C: 'ashraf.lotfy@guc.edu.eg',
    D: 'sameh.naguib@guc.edu.eg',
  });
  assert.ok(Object.isFrozen(LOST_FOUND_WORKERS));
  assert.doesNotThrow(() => assertWorkerConfiguration());
});

test('the worker configuration must cover exactly A, B, C and D', () => {
  const { D, ...missingD } = LOST_FOUND_WORKERS;
  assert.ok(D);
  assert.throws(() => assertWorkerConfiguration(missingD), /exactly buildings A, B, C and D/);
  assert.throws(() => assertWorkerConfiguration({ ...LOST_FOUND_WORKERS, E: 'extra.person@guc.edu.eg' }), /exactly buildings A, B, C and D/);
});

test('a worker cannot hold two buildings', () => {
  assert.throws(() => assertWorkerConfiguration({ ...LOST_FOUND_WORKERS, D: LOST_FOUND_WORKERS.A }), /cannot hold two buildings/);
});

test('worker emails must be lowercase staff @guc.edu.eg addresses', () => {
  for (const email of ['Sameh.Naguib@guc.edu.eg', ' sameh.naguib@guc.edu.eg', 'sameh.naguib@student.guc.edu.eg', 'sameh.naguib@gmail.com', null, 42]) {
    assert.throws(() => assertWorkerConfiguration({ ...LOST_FOUND_WORKERS, D: email }), /lowercase @guc.edu.eg/, String(email));
  }
});

test('malformed worker emails are rejected', () => {
  for (const email of ['@guc.edu.eg', 'person@@guc.edu.eg', 'person with spaces@guc.edu.eg']) {
    assert.throws(() => assertWorkerConfiguration({ ...LOST_FOUND_WORKERS, D: email }), /lowercase @guc.edu.eg/, email);
  }
});

// ---- Building access

test('each active staff worker manages only their own building', () => {
  for (const building of LOST_FOUND_BUILDINGS) {
    const user = worker(building);
    assert.equal(assignedBuildingOf(user), building);
    for (const other of LOST_FOUND_BUILDINGS) assert.equal(canManageBuilding(user, other), other === building);
    assert.equal(canManageBuilding(user, 'E'), false);
    assert.deepEqual(viewableBuildings(user), [building]);
  }
});

test('worker emails are compared case-insensitively and without surrounding spaces', () => {
  assert.equal(assignedBuildingOf(worker('A', { email: '  Hisham.Fouad@GUC.edu.eg ' })), 'A');
});

test('a listed email gives no access unless the account role is exactly staff', () => {
  for (const role of ['advisor', 'coordinator', 'administrator', 'normal_student', 'advising_student']) {
    const user = worker('B', { role });
    assert.equal(assignedBuildingOf(user), null, role);
    assert.equal(canManageBuilding(user, 'B'), false, role);
  }
});

test('a worker who becomes an advisor loses all Lost & Found access', () => {
  const demoted = worker('C', { role: 'advisor' });
  assert.equal(canManageBuilding(demoted, 'C'), false);
  assert.deepEqual(viewableBuildings(demoted), []);
  assert.equal(canViewBuilding(demoted, 'C'), false);
});

test('a deactivated worker has no access', () => {
  const inactive = worker('D', { isActive: false });
  assert.equal(assignedBuildingOf(inactive), null);
  assert.equal(canManageBuilding(inactive, 'D'), false);
  assert.deepEqual(viewableBuildings(inactive), []);
});

test('display names are never used: a namesake with another email gets nothing', () => {
  const namesake = account('staff', { fullName: 'Hisham Fouad', email: 'hisham.fouad2@guc.edu.eg' });
  assert.equal(assignedBuildingOf(namesake), null);
  assert.deepEqual(viewableBuildings(namesake), []);
});

test('other staff accounts, and accounts without an email, have no access', () => {
  assert.equal(assignedBuildingOf(account('staff')), null);
  assert.equal(assignedBuildingOf(worker('A', { email: undefined })), null);
  assert.equal(assignedBuildingOf(null), null);
  assert.deepEqual(viewableBuildings(account('staff')), []);
  assert.deepEqual(viewableBuildings(null), []);
});

test('a Coordinator reads all four buildings but never manages any', () => {
  const coordinator = account('coordinator');
  assert.deepEqual(viewableBuildings(coordinator), ['A', 'B', 'C', 'D']);
  for (const building of LOST_FOUND_BUILDINGS) {
    assert.equal(canViewBuilding(coordinator, building), true);
    assert.equal(canManageBuilding(coordinator, building), false);
  }
  assert.equal(assignedBuildingOf(coordinator), null);
});

test('a deactivated Coordinator reads nothing', () => {
  assert.deepEqual(viewableBuildings(account('coordinator', { isActive: false })), []);
});

test('changing the returned building list cannot widen access', () => {
  const coordinator = account('coordinator');
  viewableBuildings(coordinator).push('E');
  assert.deepEqual(viewableBuildings(coordinator), ['A', 'B', 'C', 'D']);
  assert.deepEqual(LOST_FOUND_BUILDINGS, ['A', 'B', 'C', 'D']);
});

test('advisors, administrators and students have no staff access', () => {
  for (const role of ['advisor', 'administrator', 'normal_student', 'advising_student']) {
    const user = account(role);
    assert.deepEqual(viewableBuildings(user), [], role);
    for (const building of LOST_FOUND_BUILDINGS) assert.equal(canManageBuilding(user, building), false, role);
  }
});

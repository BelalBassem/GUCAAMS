import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_ITEM_FORM, ITEM_LIMITS, LOST_FOUND_TABS, buildingList, cairoToday, canManageBuilding, dateOnlyAsLocal, hasLostFoundAccess,
  hubTabsFor, isDateOnly, isReadOnlyViewer, itemPayload, toAccess, toStaffClaim, toStaffItem, validateItemForm,
  canDecideClaim, claimAvailability, toMyClaim, toStudentItem,
} from '../src/utils/lostFound.js'
import { LOST_ITEM_STATUS, statusMeta } from '../src/utils/statuses.js'
import { appLinkFor, sidebarFor } from '../src/routes/routeConfig.js'
import { ROLES } from '../src/utils/roles.js'

// Lost & Found Hub (Sprint 3): access comes only from GET /lost-found/me. The
// bodies below have the shape of server/controllers/lostFoundAccessController.js.
const BUILDINGS = ['A', 'B', 'C', 'D']
const CATEGORIES = [{ value: 'ELECTRONICS', label: 'Electronics' }, { value: 'KEYS', label: 'Keys' }]
const me = (permissions, staffAssignment = null) => ({
  staffAssignment,
  permissions: { canBrowse: false, canClaim: false, canRegister: false, canDecide: false, inventoryBuildings: [], ...permissions },
  buildings: BUILDINGS,
  categories: CATEGORIES,
  retentionYears: 5,
})
const tabIds = (access) => hubTabsFor(access).map((tab) => tab.id)

test('a student browses and claims, and never sees staff tabs', () => {
  const access = toAccess(me({ canBrowse: true, canClaim: true }))
  assert.equal(access.staffBuilding, null)
  assert.equal(access.canClaim, true)
  assert.deepEqual(tabIds(access), [LOST_FOUND_TABS.BROWSE, LOST_FOUND_TABS.MY_CLAIMS])
  assert.equal(isReadOnlyViewer(access), false)
  assert.deepEqual(access.categories, CATEGORIES)
  assert.equal(access.retentionYears, 5)
})

test('a student without a valid student ID can browse but not claim', () => {
  const access = toAccess(me({ canBrowse: true, canClaim: false }))
  assert.equal(access.canBrowse, true)
  assert.equal(access.canClaim, false)
  assert.deepEqual(tabIds(access), [LOST_FOUND_TABS.BROWSE, LOST_FOUND_TABS.MY_CLAIMS])
})

test("a building's worker (plain staff role) manages only that building", () => {
  const access = toAccess(me({ canRegister: true, canDecide: true, inventoryBuildings: ['B'] }, { building: 'B' }))
  assert.equal(access.staffBuilding, 'B')
  assert.deepEqual(tabIds(access), [LOST_FOUND_TABS.INVENTORY, LOST_FOUND_TABS.CLAIMS])
  assert.equal(canManageBuilding(access, 'B'), true)
  for (const other of ['A', 'C', 'D']) assert.equal(canManageBuilding(access, other), false)
  assert.equal(isReadOnlyViewer(access), false)
})

test('a Coordinator reads all four buildings and manages none', () => {
  const access = toAccess(me({ inventoryBuildings: BUILDINGS }))
  assert.deepEqual(access.inventoryBuildings, BUILDINGS)
  assert.deepEqual(tabIds(access), [LOST_FOUND_TABS.INVENTORY, LOST_FOUND_TABS.CLAIMS])
  assert.equal(isReadOnlyViewer(access), true)
  for (const building of BUILDINGS) assert.equal(canManageBuilding(access, building), false)
})

test('Advisors, Administrators and unassigned Staff get no access', () => {
  const access = toAccess(me({}))
  assert.deepEqual(hubTabsFor(access), [])
  assert.equal(hasLostFoundAccess(access), false)
  assert.equal(hasLostFoundAccess(undefined), false)
})

test('only an explicit true grants a permission', () => {
  const access = toAccess(me({ canBrowse: 'true', canClaim: 1, canRegister: 'yes', canDecide: {} }, { building: 'B' }))
  assert.equal(access.canBrowse, false)
  assert.equal(access.canClaim, false)
  assert.equal(access.canRegister, false)
  assert.equal(access.canDecide, false)
})

test('worker actions need an assignment to a building the server lists', () => {
  const unknown = toAccess(me({ canRegister: true, canDecide: true, inventoryBuildings: ['Z'] }, { building: 'Z' }))
  assert.equal(unknown.staffBuilding, null)
  assert.equal(unknown.canRegister, false)
  assert.equal(unknown.canDecide, false)
  assert.deepEqual(unknown.inventoryBuildings, [])
  assert.equal(canManageBuilding(unknown, 'Z'), false)

  const unassigned = toAccess(me({ canRegister: true, canDecide: true }))
  assert.equal(unassigned.canRegister, false)
  assert.equal(unassigned.canDecide, false)
})

test('a missing or malformed /me body grants nothing', () => {
  for (const body of [undefined, null, 'nope', {}, { permissions: null, buildings: 'ABCD', categories: 'x' }]) {
    const access = toAccess(body)
    assert.equal(hasLostFoundAccess(access), false)
    assert.deepEqual(access.buildings, [])
    assert.deepEqual(access.categories, [])
    assert.equal(access.retentionYears, null)
  }
})

test('categories keep the server labels and drop malformed entries', () => {
  const access = toAccess({ ...me({ canBrowse: true }), categories: [{ value: 'BAGS', label: 'Bags' }, { value: 'OTHER' }, { label: 'No value' }, null] })
  assert.deepEqual(access.categories, [{ value: 'BAGS', label: 'Bags' }, { value: 'OTHER', label: 'OTHER' }])
})

test('building lists read naturally', () => {
  assert.equal(buildingList(['B']), 'Building B')
  assert.equal(buildingList(['A', 'B']), 'Buildings A and B')
  assert.equal(buildingList(BUILDINGS), 'Buildings A, B, C and D')
  assert.equal(buildingList([]), '')
})

test('the sidebar offers Lost & Found to students, Staff and Coordinators only', () => {
  const sidebarPaths = (role) => sidebarFor(role).flatMap((group) => group.items.map((item) => item.path))
  for (const role of [ROLES.NORMAL_STUDENT, ROLES.ADVISING_STUDENT, ROLES.STAFF, ROLES.COORDINATOR]) {
    const services = sidebarFor(role).find((group) => group.label === 'Services')
    assert.deepEqual(services?.items.map((item) => item.path), ['/lost-found'], role)
    assert.equal(appLinkFor('/lost-found/inventory', role), '/lost-found/inventory')
  }
  // The server never gives Advisors or Administrators Lost & Found access.
  for (const role of [ROLES.ADVISOR, ROLES.ADMINISTRATOR]) {
    assert.ok(!sidebarPaths(role).includes('/lost-found'), role)
    assert.equal(appLinkFor('/lost-found', role), null)
  }
})

test('item statuses have their own badges (no expired status)', () => {
  assert.deepEqual(Object.values(LOST_ITEM_STATUS), ['FOUND', 'CLAIMED'])
  assert.equal(statusMeta(LOST_ITEM_STATUS.FOUND).label, 'Found')
  assert.equal(statusMeta(LOST_ITEM_STATUS.CLAIMED).label, 'Claimed')
})

// ---- Commit 2: registration and inventory

const validForm = { ...EMPTY_ITEM_FORM, name: ' Black calculator ', category: 'ELECTRONICS', description: ' Casio, scratched lid ' }
const formContext = { categories: CATEGORIES, buildings: BUILDINGS, today: '2026-12-06' }

test('the Register Item form needs a name, a listed category and a description', () => {
  assert.deepEqual(validateItemForm(validForm, formContext), {})
  const errors = validateItemForm({ ...EMPTY_ITEM_FORM, name: '   ', description: '  ' }, formContext)
  assert.deepEqual(Object.keys(errors).sort(), ['category', 'description', 'name'])
  assert.ok(validateItemForm({ ...validForm, category: 'WEAPONS' }, formContext).category)
})

test('the Register Item form applies the server limits', () => {
  assert.ok(validateItemForm({ ...validForm, name: 'x'.repeat(ITEM_LIMITS.name + 1) }, formContext).name)
  assert.ok(validateItemForm({ ...validForm, description: 'x'.repeat(ITEM_LIMITS.description + 1) }, formContext).description)
  assert.ok(validateItemForm({ ...validForm, locationDetails: 'x'.repeat(ITEM_LIMITS.locationDetails + 1) }, formContext).locationDetails)
  assert.ok(validateItemForm({ ...validForm, foundBuilding: 'Z' }, formContext).foundBuilding)
  assert.deepEqual(validateItemForm({ ...validForm, name: 'x'.repeat(ITEM_LIMITS.name), foundBuilding: 'C' }, formContext), {})
})

test('the date found is optional, a real date, and not in the future (Cairo)', () => {
  assert.deepEqual(validateItemForm({ ...validForm, dateFound: '2026-12-06' }, formContext), {})
  assert.ok(validateItemForm({ ...validForm, dateFound: '2026-12-07' }, formContext).dateFound)
  assert.ok(validateItemForm({ ...validForm, dateFound: '2026-02-30' }, formContext).dateFound)
  assert.equal(isDateOnly('2026-02-28'), true)
  assert.equal(isDateOnly('2026-2-28'), false)
  // 23:30 UTC on 5 Dec is already 6 Dec in Cairo.
  assert.equal(cairoToday(new Date('2026-12-05T23:30:00Z')), '2026-12-06')
})

test('registration sends only the fields the server accepts', () => {
  const body = itemPayload({ ...validForm, dateReceived: '2020-01-01', inventoryReference: 'A1', status: 'CLAIMED' }, 'B')
  assert.deepEqual(body, { name: 'Black calculator', category: 'ELECTRONICS', description: 'Casio, scratched lid', roomBuilding: 'B' })
  const full = itemPayload({ ...validForm, foundBuilding: 'C', locationDetails: ' Near H12 ', dateFound: '2026-12-04' }, 'B')
  assert.deepEqual(full, { name: 'Black calculator', category: 'ELECTRONICS', description: 'Casio, scratched lid', roomBuilding: 'B', foundBuilding: 'C', locationDetails: 'Near H12', dateFound: '2026-12-04' })
})

test('a date-only value keeps its day in every time zone', () => {
  const date = dateOnlyAsLocal('2026-12-04')
  assert.deepEqual([date.getFullYear(), date.getMonth(), date.getDate()], [2026, 11, 4])
  assert.equal(dateOnlyAsLocal('not a date'), null)
})

// staffItem and staffClaim as server/controllers/lostItemController.js and lostItemClaimController.js send them
const serverStaffItem = {
  id: 'item1', name: 'Calculator', category: 'ELECTRONICS', categoryLabel: 'Electronics', description: 'Black',
  roomBuilding: 'B', foundBuilding: null, locationDetails: null, dateFound: '2026-12-04', dateReceived: '2026-12-05T08:00:00.000Z',
  hasPendingClaims: true, inventoryReference: 'B7', status: 'CLAIMED', retainUntil: '2031-12-05T08:00:00.000Z',
  academicTerm: { id: 'term1', name: 'Winter 2026' }, academicYear: '2026/2027',
  registeredBy: { id: 'w1', fullName: 'Walid Saber' }, claimedBy: { id: 's1', fullName: 'Youssef Adel', studentId: '58-1234' },
  collectedAt: '2026-12-06T10:00:00.000Z', handedOverBy: { id: 'w1', fullName: 'Walid Saber' }, pendingClaimCount: 2,
}

test('the staff item adapter keeps the reference, term and collection details', () => {
  const item = toStaffItem(serverStaffItem)
  assert.equal(item.inventoryReference, 'B7')
  assert.equal(item.status, 'CLAIMED')
  assert.deepEqual(item.academicTerm, { id: 'term1', name: 'Winter 2026' })
  assert.deepEqual(item.claimedBy, { id: 's1', fullName: 'Youssef Adel', studentId: '58-1234' })
  assert.deepEqual(item.handedOverBy, { id: 'w1', fullName: 'Walid Saber' })
  assert.equal(item.pendingClaimCount, 2)
  const bare = toStaffItem({ ...serverStaffItem, claimedBy: null, handedOverBy: null, academicTerm: null, dateFound: 'garbage', pendingClaimCount: undefined })
  assert.equal(bare.claimedBy, null)
  assert.equal(bare.academicTerm, null)
  assert.equal(bare.dateFound, null)
  assert.equal(bare.pendingClaimCount, 0)
})

test('the staff claim adapter keeps the claimant and the decision', () => {
  const claim = toStaffClaim({
    id: 'c1', status: 'REJECTED', building: 'B', requestedAt: '2026-12-05T09:00:00.000Z',
    student: { id: 's2', fullName: 'Malak Hany', email: 'malak@student.guc.edu.eg', studentId: '58-4321' },
    item: { id: 'item1', name: 'Calculator', category: 'ELECTRONICS', inventoryReference: 'B7', status: 'CLAIMED' },
    decidedBy: { id: 'w1', fullName: 'Walid Saber' }, decidedAt: '2026-12-06T10:00:00.000Z', decisionNote: null, resolution: 'ITEM_CLAIMED_BY_ANOTHER',
  })
  assert.equal(claim.student.studentId, '58-4321')
  assert.equal(claim.item.inventoryReference, 'B7')
  assert.equal(claim.resolution, 'ITEM_CLAIMED_BY_ANOTHER')
  assert.deepEqual(claim.decidedBy, { id: 'w1', fullName: 'Walid Saber' })
})

// ---- Commit 3: student browsing and claims

test('the student item adapter never carries references, staff, claimants or retention', () => {
  // Even a response that wrongly included private fields must not reach a student screen.
  const item = toStudentItem({ ...serverStaffItem, myClaim: { id: 'c1', status: 'PENDING', requestedAt: '2026-12-06T09:00:00.000Z' } })
  const text = JSON.stringify(item)
  for (const secret of ['B7', 'Walid Saber', 'Youssef Adel', '58-1234', '2031-12-05']) assert.ok(!text.includes(secret), secret)
  for (const key of ['inventoryReference', 'registeredBy', 'claimedBy', 'handedOverBy', 'retainUntil', 'status', 'academicTerm']) assert.ok(!(key in item), key)
  assert.deepEqual(Object.keys(item).sort(), ['category', 'categoryLabel', 'dateFound', 'dateReceived', 'description', 'foundBuilding', 'hasPendingClaims', 'id', 'locationDetails', 'myClaim', 'name', 'roomBuilding'])
  assert.deepEqual(item.myClaim, { id: 'c1', status: 'PENDING', requestedAt: '2026-12-06T09:00:00.000Z' })
  assert.equal(toStudentItem({ ...serverStaffItem, myClaim: null }).myClaim, null)
})

test('the my-claim adapter keeps the decision and the item it is for', () => {
  const claim = toMyClaim({
    id: 'c1', status: 'REJECTED', requestedAt: '2026-12-05T09:00:00.000Z', decidedAt: '2026-12-06T10:00:00.000Z', decisionNote: 'Wrong colour',
    item: { id: 'item1', name: 'Calculator', category: 'ELECTRONICS', categoryLabel: 'Electronics', roomBuilding: 'B', inventoryReference: 'B7' },
  })
  assert.equal(claim.decisionNote, 'Wrong colour')
  assert.deepEqual(claim.item, { id: 'item1', name: 'Calculator', category: 'ELECTRONICS', categoryLabel: 'Electronics', roomBuilding: 'B' })
})

test('Request claim is offered only when the student may claim and has no pending claim', () => {
  const student = toAccess(me({ canBrowse: true, canClaim: true }))
  assert.deepEqual(claimAvailability(student, { myClaim: null }), { allowed: true })
  assert.deepEqual(claimAvailability(student, { myClaim: { status: 'REJECTED' } }), { allowed: true })
  assert.equal(claimAvailability(student, { myClaim: { status: 'PENDING' } }).allowed, false)
  assert.equal(claimAvailability(toAccess(me({ canBrowse: true, canClaim: false })), { myClaim: null }).allowed, false)
  assert.equal(claimAvailability(toAccess(me({ inventoryBuildings: BUILDINGS })), { myClaim: null }).allowed, false)
})

// ---- Commit 4: claim decisions

test("only the claim's own building worker may decide it, and only while pending", () => {
  const workerB = toAccess(me({ canRegister: true, canDecide: true, inventoryBuildings: ['B'] }, { building: 'B' }))
  const coordinator = toAccess(me({ inventoryBuildings: BUILDINGS }))
  assert.equal(canDecideClaim(workerB, { status: 'PENDING', building: 'B' }), true)
  assert.equal(canDecideClaim(workerB, { status: 'PENDING', building: 'A' }), false)
  assert.equal(canDecideClaim(workerB, { status: 'ACCEPTED', building: 'B' }), false)
  assert.equal(canDecideClaim(workerB, { status: 'REJECTED', building: 'B' }), false)
  for (const building of BUILDINGS) assert.equal(canDecideClaim(coordinator, { status: 'PENDING', building }), false)
})

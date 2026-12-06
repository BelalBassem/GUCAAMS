import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LOST_FOUND_TABS, buildingList, canManageBuilding, hasLostFoundAccess, hubTabsFor, isReadOnlyViewer, toAccess,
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

// Lost & Found Hub (Sprint 3): the app's shape of GET /lost-found/me and the
// rules for which hub tabs a user sees. Pure functions (no React), so
// test/lostFound.test.js can import them. Access always comes from the
// server's permissions, never from the user's global role.

// The hub's address (routes/routeConfig.js); each tab is /lost-found/<tab>.
export const LOST_FOUND_PATH = '/lost-found'

export const LOST_FOUND_TABS = {
  BROWSE: 'browse',
  MY_CLAIMS: 'my-claims',
  INVENTORY: 'inventory',
  CLAIMS: 'claims',
}

export const buildingLabel = (building) => `Building ${building}`

// ['A'] -> 'Building A'; ['A', 'B', 'C'] -> 'Buildings A, B and C'
export function buildingList(buildings) {
  if (!buildings?.length) return ''
  if (buildings.length === 1) return buildingLabel(buildings[0])
  return `Buildings ${buildings.slice(0, -1).join(', ')} and ${buildings.at(-1)}`
}

const textList = (value) => (Array.isArray(value) ? value.filter((entry) => typeof entry === 'string' && entry) : [])

// GET /lost-found/me in the app's shape. Only an explicit `true` grants a
// permission, and only a building the server lists counts, so a missing or
// malformed field never opens anything.
//   staffBuilding       the building this account manages, or null
//   canBrowse, canClaim  student actions (canClaim is false without a valid student ID)
//   canRegister, canDecide  the worker's actions, for staffBuilding only
//   inventoryBuildings  buildings whose inventory and claims may be read
export function toAccess(data) {
  const body = data && typeof data === 'object' ? data : {}
  const permissions = body.permissions && typeof body.permissions === 'object' ? body.permissions : {}
  const buildings = textList(body.buildings)
  const assigned = body.staffAssignment?.building
  const staffBuilding = buildings.includes(assigned) ? assigned : null
  const canBrowse = permissions.canBrowse === true
  return {
    staffBuilding,
    canBrowse,
    canClaim: canBrowse && permissions.canClaim === true,
    canRegister: staffBuilding !== null && permissions.canRegister === true,
    canDecide: staffBuilding !== null && permissions.canDecide === true,
    inventoryBuildings: textList(permissions.inventoryBuildings).filter((building) => buildings.includes(building)),
    buildings,
    categories: (Array.isArray(body.categories) ? body.categories : [])
      .filter((category) => typeof category?.value === 'string' && category.value)
      .map((category) => ({ value: category.value, label: typeof category.label === 'string' && category.label ? category.label : category.value })),
    retentionYears: Number.isInteger(body.retentionYears) && body.retentionYears > 0 ? body.retentionYears : null,
  }
}

// A worker may register items and decide claims of their own building only.
export const canManageBuilding = (access, building) => Boolean(access?.canDecide) && building === access.staffBuilding

// Reads inventory without managing any building (a Coordinator).
export const isReadOnlyViewer = (access) => Boolean(access) && access.inventoryBuildings.length > 0 && !access.canRegister && !access.canDecide

// The hub's tabs for this user, in order; empty means no Lost & Found access.
export function hubTabsFor(access) {
  if (!access) return []
  const tabs = []
  if (access.canBrowse) {
    tabs.push({ id: LOST_FOUND_TABS.BROWSE, label: 'Browse items' })
    tabs.push({ id: LOST_FOUND_TABS.MY_CLAIMS, label: 'My claims' })
  }
  if (access.inventoryBuildings.length) {
    tabs.push({ id: LOST_FOUND_TABS.INVENTORY, label: 'Inventory' })
    tabs.push({ id: LOST_FOUND_TABS.CLAIMS, label: 'Claims' })
  }
  return tabs
}

export const hasLostFoundAccess = (access) => hubTabsFor(access).length > 0

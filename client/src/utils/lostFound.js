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

// ---- Dates
// dateFound and the filters are date-only 'YYYY-MM-DD' values in Cairo time;
// dateReceived, retainUntil and decision times are full timestamps.
export const UNIVERSITY_TIME_ZONE = 'Africa/Cairo'
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

export function isDateOnly(value) {
  const match = typeof value === 'string' ? DATE_ONLY.exec(value) : null
  if (!match) return false
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.toISOString().slice(0, 10) === value
}

// Today's date in Cairo as 'YYYY-MM-DD' (the latest date an item can have been found).
export function cairoToday(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: UNIVERSITY_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

// A 'YYYY-MM-DD' value as a local Date at midnight, so formatDate shows that
// same day in every time zone (new Date('2026-12-04') would be UTC midnight).
export function dateOnlyAsLocal(value) {
  if (!isDateOnly(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

// ---- Staff records (GET /lost-found/staff/items[/:id], staff claims)
const idOf = (value) => (value == null ? null : String(value.id ?? value._id ?? value))
const personOf = (value) => (value && typeof value === 'object' ? { id: idOf(value), fullName: value.fullName ?? null } : null)

// Why a claim was decided (staffClaim.resolution).
export const CLAIM_RESOLUTION_LABELS = {
  STAFF_DECISION: 'Decided by the room staff',
  ITEM_CLAIMED_BY_ANOTHER: 'The item was handed to another claimant',
}

// staffItem: an item with its inventory reference, status and collection
// details. Only staff and Coordinator screens use it.
export function toStaffItem(item) {
  return {
    id: idOf(item),
    name: item.name ?? '',
    category: item.category ?? null,
    categoryLabel: item.categoryLabel ?? item.category ?? '',
    description: item.description ?? '',
    roomBuilding: item.roomBuilding ?? null,
    foundBuilding: item.foundBuilding ?? null,
    locationDetails: item.locationDetails ?? null,
    dateFound: isDateOnly(item.dateFound) ? item.dateFound : null,
    dateReceived: item.dateReceived ?? null,
    inventoryReference: item.inventoryReference ?? null,
    status: item.status ?? null,
    retainUntil: item.retainUntil ?? null,
    academicTerm: item.academicTerm ? { id: idOf(item.academicTerm), name: item.academicTerm.name ?? null } : null,
    academicYear: item.academicYear ?? null,
    registeredBy: personOf(item.registeredBy),
    claimedBy: item.claimedBy ? { ...personOf(item.claimedBy), studentId: item.claimedBy.studentId ?? null } : null,
    collectedAt: item.collectedAt ?? null,
    handedOverBy: personOf(item.handedOverBy),
    pendingClaimCount: Number.isInteger(item.pendingClaimCount) ? item.pendingClaimCount : 0,
  }
}

// staffClaim: a claim with the claimant's identity, for staff and Coordinators.
export function toStaffClaim(claim) {
  return {
    id: idOf(claim),
    status: claim.status ?? null,
    resolution: claim.resolution ?? null,
    building: claim.building ?? null,
    requestedAt: claim.requestedAt ?? null,
    student: {
      id: idOf(claim.student),
      fullName: claim.student?.fullName ?? null,
      email: claim.student?.email ?? null,
      studentId: claim.student?.studentId ?? null,
    },
    item: claim.item
      ? { id: idOf(claim.item), name: claim.item.name ?? '', category: claim.item.category ?? null, inventoryReference: claim.item.inventoryReference ?? null, status: claim.item.status ?? null }
      : null,
    decidedBy: personOf(claim.decidedBy),
    decidedAt: claim.decidedAt ?? null,
    decisionNote: claim.decisionNote ?? null,
  }
}

// ---- Student records (GET /lost-found/items[/:id], claims/me)
// Built field by field from the student contract, so an inventory reference,
// staff identity, claimant or retention deadline can never reach a student
// screen, even if a response carried one.
export function toStudentItem(item) {
  const myClaim = item.myClaim && typeof item.myClaim === 'object'
    ? { id: idOf(item.myClaim), status: item.myClaim.status ?? null, requestedAt: item.myClaim.requestedAt ?? null }
    : null
  return {
    id: idOf(item),
    name: item.name ?? '',
    category: item.category ?? null,
    categoryLabel: item.categoryLabel ?? item.category ?? '',
    description: item.description ?? '',
    roomBuilding: item.roomBuilding ?? null,
    foundBuilding: item.foundBuilding ?? null,
    locationDetails: item.locationDetails ?? null,
    dateFound: isDateOnly(item.dateFound) ? item.dateFound : null,
    dateReceived: item.dateReceived ?? null,
    hasPendingClaims: item.hasPendingClaims === true,
    myClaim,
  }
}

// myClaim: the student's own claim and the item it is for.
export function toMyClaim(claim) {
  return {
    id: idOf(claim),
    status: claim.status ?? null,
    requestedAt: claim.requestedAt ?? null,
    decidedAt: claim.decidedAt ?? null,
    decisionNote: claim.decisionNote ?? null,
    item: claim.item
      ? { id: idOf(claim.item), name: claim.item.name ?? '', category: claim.item.category ?? null, categoryLabel: claim.item.categoryLabel ?? claim.item.category ?? '', roomBuilding: claim.item.roomBuilding ?? null }
      : null,
  }
}

// Whether this student may request this item now, and why not.
// { allowed: true } or { allowed: false, reason }
export function claimAvailability(access, item) {
  if (!access?.canBrowse) return { allowed: false, reason: 'Only students can request items.' }
  if (!access.canClaim) return { allowed: false, reason: 'A claim needs the student ID on your account, and yours has none yet.' }
  if (item?.myClaim?.status === 'PENDING') return { allowed: false, reason: 'You already requested this item. The Lost & Found staff will decide.' }
  return { allowed: true }
}

// ---- Claim decisions (POST /lost-found/staff/claims/:id/accept | reject)
export const DECISION_NOTE_LIMIT = 500
export const CLAIM_DECISIONS = { ACCEPT: 'accept', REJECT: 'reject' }

// The three things a worker confirms before accepting: acceptance hands the
// item over for good, so it happens only in person.
export const ACCEPT_CHECKLIST = [
  { key: 'visited', label: 'The student is here in person at this Lost & Found room.' },
  { key: 'verified', label: 'I have verified that the item belongs to this student.' },
  { key: 'handedOver', label: 'I am handing the item over to the student now.' },
]

// Whether this account may accept or reject this claim: a PENDING claim of
// the worker's own building. Coordinators never may.
export const canDecideClaim = (access, claim) => claim?.status === 'PENDING' && canManageBuilding(access, claim.building)

// ---- Register Item form (POST /lost-found/items)
// The server's limits (server/controllers/lostItemController.js registerSchema).
export const ITEM_LIMITS = { name: 100, description: 1000, locationDetails: 300 }

export const EMPTY_ITEM_FORM = { name: '', category: '', description: '', foundBuilding: '', locationDetails: '', dateFound: '' }

// { field: message } for every problem; {} when the form can be sent.
export function validateItemForm(form, { categories = [], buildings = [], today = cairoToday() } = {}) {
  const errors = {}
  const name = form.name?.trim() ?? ''
  const description = form.description?.trim() ?? ''
  const location = form.locationDetails?.trim() ?? ''
  if (!name) errors.name = 'Enter the item name.'
  else if (name.length > ITEM_LIMITS.name) errors.name = `Use at most ${ITEM_LIMITS.name} characters.`
  if (!form.category) errors.category = 'Choose a category.'
  else if (!categories.some((category) => category.value === form.category)) errors.category = 'Choose one of the listed categories.'
  if (!description) errors.description = 'Describe the item so its owner can recognise it.'
  else if (description.length > ITEM_LIMITS.description) errors.description = `Use at most ${ITEM_LIMITS.description} characters.`
  if (location.length > ITEM_LIMITS.locationDetails) errors.locationDetails = `Use at most ${ITEM_LIMITS.locationDetails} characters.`
  if (form.foundBuilding && !buildings.includes(form.foundBuilding)) errors.foundBuilding = 'Choose one of the listed buildings.'
  if (form.dateFound) {
    if (!isDateOnly(form.dateFound)) errors.dateFound = 'Enter a valid date.'
    else if (form.dateFound > today) errors.dateFound = 'The date found cannot be in the future.'
  }
  return errors
}

// The request body: only the fields the server accepts. The room is always the
// worker's own building; the server generates the reference, dates, status and
// staff identity, so they are never sent.
export function itemPayload(form, roomBuilding) {
  const body = { name: form.name.trim(), category: form.category, description: form.description.trim(), roomBuilding }
  if (form.foundBuilding) body.foundBuilding = form.foundBuilding
  if (form.locationDetails?.trim()) body.locationDetails = form.locationDetails.trim()
  if (form.dateFound) body.dateFound = form.dateFound
  return body
}

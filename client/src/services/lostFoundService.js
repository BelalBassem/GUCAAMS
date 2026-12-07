import apiClient from './apiClient.js'
import { toAccess, toMyClaim, toStaffClaim, toStaffItem, toStudentItem } from '../utils/lostFound.js'

// Lost & Found Hub (Sprint 3). Contract status for every function in this file:
// agreed with Habiba (read from server/routes/lostFoundRoutes.js and the
// lostFound*/lostItem* controllers, 6 Dec 2026). The server mounts these at
// /api/lost-found; apiClient adds /api. Errors are { error, code }, but a
// wrong-role 403 from the shared requireRole may carry no code.

// GET /lost-found/me (any signed-in account)
// Response: { staffAssignment: { building } | null,
//   permissions: { canBrowse, canClaim, canRegister, canDecide, inventoryBuildings },
//   buildings: ['A', 'B', 'C', 'D'], categories: [{ value, label }], retentionYears }
// Returns it through toAccess: a missing or malformed field grants nothing.
export async function getLostFoundAccess() {
  const { data } = await apiClient.get('/lost-found/me')
  return toAccess(data)
}

// Query values left empty are not sent: the server answers 400 INVALID_QUERY
// for an empty filter value.
const queryParams = (params) => Object.fromEntries(Object.entries(params).filter(([, value]) => value !== '' && value != null))

// ---- Students: available items and their own claims

// GET /lost-found/items (students)
// Query:    search (name, description or category label), category, building (the
//   Lost & Found room), foundBuilding, dateLost ('YYYY-MM-DD': items found on or
//   after it, using the Cairo day received when dateFound is missing), sort
//   (newest | oldest), page, limit <= 100
// Response: { items: [studentItem], page, limit, total }. FOUND items within
//   retention only, never references, staff or claimants.
// Errors:   400 INVALID_QUERY; 403 (not a student; may carry no code)
export async function getAvailableItems(params = {}) {
  const { data } = await apiClient.get('/lost-found/items', { params: queryParams(params) })
  return { items: (data.items ?? []).map(toStudentItem), page: data.page, limit: data.limit, total: data.total ?? 0 }
}

// GET /lost-found/items/:id (students)
// Response: { item: studentItem } with myClaim { id, status, requestedAt } | null
// Errors:   400 INVALID_ID; 404 ITEM_NOT_FOUND (also claimed or past retention)
export async function getAvailableItem(itemId) {
  const { data } = await apiClient.get(`/lost-found/items/${encodeURIComponent(itemId)}`)
  return toStudentItem(data.item)
}

// POST /lost-found/items/:id/claims (students; empty body)
// Response: 201 { claim: myClaim }. The item stays FOUND until the room's staff accept a claim.
// Errors:   404 ITEM_NOT_FOUND; 409 ITEM_NOT_AVAILABLE, CLAIM_ALREADY_PENDING,
//   STUDENT_ID_MISSING
export async function submitClaim(itemId) {
  const { data } = await apiClient.post(`/lost-found/items/${encodeURIComponent(itemId)}/claims`)
  return toMyClaim(data.claim)
}

// GET /lost-found/claims/me (students)
// Query:    status (PENDING | ACCEPTED | REJECTED), page, limit <= 100
// Response: { claims: [myClaim], page, limit, total }, newest first
export async function getMyClaims(params = {}) {
  const { data } = await apiClient.get('/lost-found/claims/me', { params: queryParams(params) })
  return { claims: (data.claims ?? []).map(toMyClaim), page: data.page, limit: data.limit, total: data.total ?? 0 }
}

// ---- Staff: registration and inventory

// POST /lost-found/items (the building's worker)
// Request:  { name (1-100), category, description (1-1000), roomBuilding (the
//   worker's own building), foundBuilding?, locationDetails? (<=300), dateFound?
//   ('YYYY-MM-DD', not after today in Cairo) }. Build it with itemPayload().
//   Any other field (dateReceived, retainUntil, inventoryReference, status...) is a 400.
// Response: 201 { item: staffItem }, with the generated inventoryReference.
// Errors:   400 INVALID_REQUEST; 403 NOT_LOST_FOUND_STAFF; 403 WRONG_BUILDING
export async function registerItem(body) {
  const { data } = await apiClient.post('/lost-found/items', body)
  return toStaffItem(data.item)
}

// GET /lost-found/staff/items (a worker: own building; a Coordinator: all four)
// Query:    status (FOUND | CLAIMED), search (name, description or reference),
//   category, academicTermId, academicYear ('2026/2027'), fromDate/toDate (Cairo
//   day received, inclusive), building (Coordinator only), page, limit <= 100
// Response: { items: [staffItem], page, limit, total,
//   filterOptions: { terms: [{ id, name }], academicYears: ['2026/2027'] } }, newest first
// Errors:   400 INVALID_QUERY; 403 FORBIDDEN; 403 WRONG_BUILDING
export async function getStaffItems(params = {}) {
  const { data } = await apiClient.get('/lost-found/staff/items', { params: queryParams(params) })
  return {
    items: (data.items ?? []).map(toStaffItem),
    page: data.page,
    limit: data.limit,
    total: data.total ?? 0,
    terms: data.filterOptions?.terms ?? [],
    academicYears: data.filterOptions?.academicYears ?? [],
  }
}

// ---- Staff: claim decisions

// GET /lost-found/staff/claims (a worker: own building; a Coordinator: all four, read-only)
// Query:    status (PENDING | ACCEPTED | REJECTED; the server defaults to PENDING),
//   itemId, search (student ID, student name, item name or reference),
//   building (Coordinator only), page, limit <= 100
// Response: { claims: [staffClaim], page, limit, total }, newest first
// Errors:   400 INVALID_QUERY; 403 FORBIDDEN; 403 WRONG_BUILDING
export async function getStaffClaims(params = {}) {
  const { data } = await apiClient.get('/lost-found/staff/claims', { params: queryParams(params) })
  return { claims: (data.claims ?? []).map(toStaffClaim), page: data.page, limit: data.limit, total: data.total ?? 0 }
}

// POST /lost-found/staff/claims/:id/accept (only the worker of the claim's building,
// after checking ownership in person and handing the item over)
// Request:  { note? (<= 500) }
// Response: { claim: staffClaim (ACCEPTED), item: staffItem (CLAIMED, with claimedBy and
//   collection details), resolvedClaims: [{ id, status: 'REJECTED', resolution:
//   'ITEM_CLAIMED_BY_ANOTHER' }] } (the other pending claims, rejected in the same transaction)
// Errors:   400 INVALID_ID/INVALID_REQUEST; 403 NOT_LOST_FOUND_STAFF (also every
//   Coordinator), WRONG_BUILDING; 404 CLAIM_NOT_FOUND; 409 CLAIM_NOT_PENDING,
//   ITEM_NOT_AVAILABLE, ITEM_RETENTION_ENDED
export async function acceptClaim(claimId, note) {
  const { data } = await apiClient.post(`/lost-found/staff/claims/${encodeURIComponent(claimId)}/accept`, note ? { note } : {})
  return { claim: toStaffClaim(data.claim), item: toStaffItem(data.item), resolvedClaims: data.resolvedClaims ?? [] }
}

// POST /lost-found/staff/claims/:id/reject (only the worker of the claim's building)
// Request:  { note? (<= 500) }
// Response: { claim: staffClaim (REJECTED) }. The item stays FOUND and listed.
// Errors:   as accept, without ITEM_NOT_AVAILABLE
export async function rejectClaim(claimId, note) {
  const { data } = await apiClient.post(`/lost-found/staff/claims/${encodeURIComponent(claimId)}/reject`, note ? { note } : {})
  return { claim: toStaffClaim(data.claim) }
}

// GET /lost-found/staff/items/:id
// Response: { item: staffItem, claims: [staffClaim] } (every retained claim, newest first)
// Errors:   400 INVALID_ID; 404 ITEM_NOT_FOUND (also for an item of a building the
//   user may not view, or past its retention)
export async function getStaffItem(itemId) {
  const { data } = await apiClient.get(`/lost-found/staff/items/${encodeURIComponent(itemId)}`)
  return { item: toStaffItem(data.item), claims: (data.claims ?? []).map(toStaffClaim) }
}

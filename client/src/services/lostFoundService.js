import apiClient from './apiClient.js'
import { toAccess, toStaffClaim, toStaffItem } from '../utils/lostFound.js'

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

// GET /lost-found/staff/items/:id
// Response: { item: staffItem, claims: [staffClaim] } (every retained claim, newest first)
// Errors:   400 INVALID_ID; 404 ITEM_NOT_FOUND (also for an item of a building the
//   user may not view, or past its retention)
export async function getStaffItem(itemId) {
  const { data } = await apiClient.get(`/lost-found/staff/items/${encodeURIComponent(itemId)}`)
  return { item: toStaffItem(data.item), claims: (data.claims ?? []).map(toStaffClaim) }
}

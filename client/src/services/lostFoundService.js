import apiClient from './apiClient.js'
import { toAccess } from '../utils/lostFound.js'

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

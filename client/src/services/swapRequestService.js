import { toScheduleSessions } from '../utils/scheduleAdapters.js'
import apiClient from './apiClient.js'
import { toStatus } from './authService.js'

// Whole-schedule swap requests between normal students (reqs 35-39; /swap).
//
// Contract status: agreed with Habiba (read from server/routes/swapRequestRoutes.js
// and server/controllers/swapRequestService.js, 12 Nov 2026). Every function
// calls the server. Normal students only, active term only, and only inside the
// term's schedule-swap window: the server checks the window on every call, so
// reads outside it are refused too (see SWAP_WINDOW_CODES).
//
//   pair:         { groupNumber, tutorialNumber }   a lecture group and one of its tutorials
//   myRequest:    one entry of the student's history (req 38)
//     { id, status (SWAP_REQUEST_STATUS), role ('REQUESTER' | 'COMPLETER'), term: { id, name },
//       from: pair,            the requester's pair when sent, or the completer's pair before the swap
//       to: pair | null,       where the student ended up after a completed swap, otherwise null
//       preferences: [pair],   requester only; [] for a completer
//       submittedAt, lastEditedAt, closedAt (ISO or null; a completer sees closedAt only),
//       closeMessage }         why an expired request closed, or null
//   openRequest:  another student's anonymous Open request the student may take (req 36)
//     { id, requesterPair: pair, desiredPairs: [pair], sessions (WeeklyTimetable shape) }

// Refusals that mean "swaps can't happen right now", not "something broke".
export const SWAP_WINDOW_CODES = ['SWAP_WINDOW_NOT_OPEN', 'SWAP_WINDOW_CLOSED', 'SWAP_WINDOW_NOT_CONFIGURED', 'NO_ACTIVE_TERM', 'NO_ASSIGNED_SCHEDULE', 'SCHEDULE_NOT_PROCESSED']
// Refusals that mean the request changed or disappeared meanwhile: refetch and show the fresh state.
export const SWAP_STALE_CODES = ['SWAP_REQUEST_NOT_FOUND', 'SWAP_REQUEST_NOT_OPEN', 'SWAP_REQUEST_CHANGED', 'SWAP_REQUEST_STALE', 'SCHEDULE_CHANGED']

export const pairKey = (pair) => `${pair.groupNumber}:${pair.tutorialNumber}`
export const pairLabel = (pair) => `Group ${pair.groupNumber} / Tutorial ${pair.tutorialNumber}`
const toPair = (pair) => (pair ? { groupNumber: pair.groupNumber, tutorialNumber: pair.tutorialNumber ?? null } : null)

// Server (GET /me, POST /:id/withdraw):
//   REQUESTER: { requestId, status, role, term: { _id, name }, originalAssignment, preferences, newAssignment,
//                submittedAt, lastEditedAt, closedAt, closeReason, closeMessage }
//   COMPLETER: { requestId, status, role, term, previousAssignment, newAssignment, completedAt }
function toMyRequest(row) {
  const completer = row.role === 'COMPLETER'
  return {
    id: String(row.requestId),
    status: toStatus(row.status),
    role: completer ? 'COMPLETER' : 'REQUESTER',
    term: { id: row.term?._id ?? null, name: row.term?.name ?? null },
    from: toPair(completer ? row.previousAssignment : row.originalAssignment),
    to: toPair(row.newAssignment),
    preferences: (row.preferences ?? []).map(toPair),
    submittedAt: row.submittedAt ?? null,
    lastEditedAt: row.lastEditedAt ?? null,
    closedAt: (completer ? row.completedAt : row.closedAt) ?? null,
    closeMessage: row.closeMessage ?? null,
  }
}

// GET /swap-requests/me   (req 38)
// The student's own requests in every term, and the swaps they completed for
// someone else, newest activity first. Stale Open requests are closed as
// Expired by the server before it answers.
// Server:   { requests: [REQUESTER or COMPLETER entry] }
// Returns:  [myRequest]
export async function getMySwapRequests() {
  const { data } = await apiClient.get('/swap-requests/me')
  return data.requests.map(toMyRequest)
}

// POST /swap-requests   (req 35)
// One Open request per student per term. The student's current pair is read by
// the server; every preference is an exact group and tutorial.
// Request:  { preferences: [pair] }
// Server:   201 { request: { _id, status, term, originalAssignment, preferences, submittedAt, lastEditedAt, ... } }
// Returns:  { id }
// Errors:   409 ACTIVE_SWAP_REQUEST_EXISTS, NO_ELIGIBLE_DESTINATIONS, SCHEDULE_CHANGED;
//           400 INELIGIBLE_PREFERENCE, CURRENT_ASSIGNMENT_SELECTED; window codes above
export async function createSwapRequest(preferences) {
  const { data } = await apiClient.post('/swap-requests', { preferences: preferences.map(toPair) })
  return { id: String(data.request._id) }
}

// PATCH /swap-requests/:id   (req 35)
// Replaces the desired pairs of the student's Open request. Saving the same
// pairs again is a no-op (unchanged: true).
// Request:  { preferences: [pair] }
// Server:   { request, unchanged }
// Returns:  { id, unchanged }
// Errors:   as createSwapRequest, plus 404 SWAP_REQUEST_NOT_FOUND, 409 SWAP_REQUEST_NOT_OPEN,
//           SWAP_REQUEST_STALE, SWAP_REQUEST_CHANGED
export async function updateSwapRequest(requestId, preferences) {
  const { data } = await apiClient.patch(`/swap-requests/${requestId}`, { preferences: preferences.map(toPair) })
  return { id: String(data.request._id), unchanged: Boolean(data.unchanged) }
}

// POST /swap-requests/:id/withdraw   (req 39)
// Only the student's own Open request; nothing else changes.
// Server:   { request: REQUESTER entry, status WITHDRAWN }
// Returns:  myRequest
// Errors:   404 SWAP_REQUEST_NOT_FOUND; 409 SWAP_REQUEST_NOT_OPEN (details.closeMessage), SWAP_REQUEST_CHANGED
export async function withdrawSwapRequest(requestId) {
  const { data } = await apiClient.post(`/swap-requests/${requestId}/withdraw`)
  return toMyRequest(data.request)
}

// GET /swap-requests/eligible   (req 36)
// Other students' Open requests that want the student's exact current pair and
// whose courses match the student's. Anonymous: only the requester's pair and
// complete timetable are sent. Oldest first.
// Server:   { term: { _id, name }, currentAssignment: pair, slots,
//             requests: [{ requestId, requesterGroup: pair, requesterSchedule: [timetable course], desiredGroups: [pair] }] }
// Returns:  { term: { id, name }, currentPair: pair, requests: [openRequest] }
export async function getOpenSwapRequests() {
  const { data } = await apiClient.get('/swap-requests/eligible')
  return {
    term: { id: data.term._id, name: data.term.name },
    currentPair: toPair(data.currentAssignment),
    requests: data.requests.map((request) => {
      const requesterPair = toPair(request.requesterGroup)
      return {
        id: String(request.requestId),
        requesterPair,
        desiredPairs: request.desiredGroups.map(toPair),
        sessions: toScheduleSessions(request.requesterSchedule, requesterPair),
      }
    }),
  }
}

// POST /swap-requests/:id/complete   (req 37)
// The student moves into the requester's pair and the requester into the
// student's, in one step. The student's own Open request, if any, closes as
// Expired because it no longer describes their schedule.
// Server:   { requestId, status: 'COMPLETED', previousAssignment, newAssignment, schedule, slots, expiredRequestId }
// Returns:  { requestId, from: pair, to: pair, closedOwnRequest (boolean) }
// Errors:   404 SWAP_REQUEST_NOT_FOUND (taken, withdrawn or no longer eligible), 409 SWAP_REQUEST_NOT_OPEN,
//           SWAP_REQUEST_CHANGED, SCHEDULE_CHANGED, seat-capacity refusals; window codes above
export async function completeSwapRequest(requestId) {
  const { data } = await apiClient.post(`/swap-requests/${requestId}/complete`)
  return { requestId: String(data.requestId), from: toPair(data.previousAssignment), to: toPair(data.newAssignment), closedOwnRequest: Boolean(data.expiredRequestId) }
}

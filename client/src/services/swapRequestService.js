import * as fake from '../mocks/swapRequests.js'
import { toScheduleSessions } from '../utils/scheduleAdapters.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'
import { getRooms } from './roomService.js'

// Whole-schedule swap requests between normal students (reqs 35-39; /swap).
//
// Contract status: PROPOSED with Habiba, not agreed. Answers from
// mocks/swapRequests.js while VITE_USE_MOCKS=true. Normal students only.
//
//   group:        { id, groupNumber, tutorialNumber }   ids are the ids of
//                 GET /schedule/swap-eligible-groups (getEligibleSwapGroups)
//   swapRequest:  { id, status (SWAP_REQUEST_STATUS), currentGroup: group, desiredGroups: [group],
//                   createdAt, completedAt | null, closedAt | null }
//   openRequest:  { id, currentGroup, desiredGroups, sessions, createdAt }   anonymous: no student is named

const toGroup = (group) => ({ id: String(group.id ?? group._id ?? `${group.groupNumber}:${group.tutorialNumber}`), groupNumber: group.groupNumber ?? null, tutorialNumber: group.tutorialNumber ?? null })

const toSwapRequest = (request) => ({
  id: String(request._id ?? request.id),
  status: toStatus(request.status),
  currentGroup: request.currentGroup ? toGroup(request.currentGroup) : null,
  desiredGroups: (request.desiredGroups ?? []).map(toGroup),
  createdAt: request.createdAt,
  completedAt: request.completedAt ?? null,
  closedAt: request.closedAt ?? null,
})

// GET /swap-requests/me   (req 39)
// Server:   { swapDeadline, requests: [{ _id, status, currentGroup, desiredGroups, createdAt, completedAt, closedAt }] }, newest first
// Returns:  { swapDeadline (ISO, the active term's scheduleSwapEnd), requests: [swapRequest] }
export async function getMySwapRequests() {
  const data = await mockOr(() => fake.listMine(), () => apiClient.get('/swap-requests/me'))
  return { swapDeadline: data.swapDeadline ?? null, requests: data.requests.map(toSwapRequest) }
}

// POST /swap-requests   (reqs 35, 38)
// The current group is the student's own and is filled in by the server.
// Request:  { desiredGroupIds }   one or more ids from getEligibleSwapGroups
// Server:   201 { request }
// Returns:  swapRequest
// Errors:   409 SWAP_ALREADY_OPEN, SWAP_DEADLINE_PASSED; 400 NO_GROUPS (fieldErrors.desiredGroupIds)
export async function createSwapRequest(desiredGroupIds) {
  const data = await mockOr(() => fake.createRequest(desiredGroupIds), () => apiClient.post('/swap-requests', { desiredGroupIds }))
  return toSwapRequest(data.request)
}

// POST /swap-requests/:id/withdraw   (req 39)
// Server:   { request }   status WITHDRAWN
// Returns:  swapRequest
// Errors:   409 SWAP_NOT_OPEN (only an Open request can be withdrawn)
export async function withdrawSwapRequest(requestId) {
  const data = await mockOr(() => fake.withdrawRequest(requestId), () => apiClient.post(`/swap-requests/${requestId}/withdraw`))
  return toSwapRequest(data.request)
}

// GET /swap-requests/open   (req 36)
// Other students' Open requests the signed-in student may take: only those
// whose desired groups include the student's group and whose course set is
// the same. The server filters; nothing identifies the requester.
// Server:   { requests: [{ _id, currentGroup, desiredGroups, createdAt,
//             sessions: [timetable course, as GET /schedule/view sends it] }] }
// Returns:  [openRequest], sessions in the WeeklyTimetable shape
export async function getOpenSwapRequests() {
  const data = await mockOr(() => fake.listOpen(), () => apiClient.get('/swap-requests/open'))
  const rooms = data.requests.length ? await getRooms().catch(() => []) : []
  return data.requests.map((request) => {
    const currentGroup = toGroup(request.currentGroup)
    return {
      id: String(request._id ?? request.id),
      currentGroup,
      desiredGroups: request.desiredGroups.map(toGroup),
      createdAt: request.createdAt,
      sessions: toScheduleSessions(request.sessions, { rooms, groupNumber: currentGroup.groupNumber, tutorialNumber: currentGroup.tutorialNumber }),
    }
  })
}

// POST /swap-requests/:id/complete   (req 37)
// Exchanges the two students' whole schedules in one step. Only the first
// valid completion succeeds.
// Server:   { request: { _id, status: 'COMPLETED', completedAt }, newGroup: { groupNumber, tutorialNumber } }
// Returns:  { requestId, newGroup }
// Errors:   409 SWAP_NO_LONGER_AVAILABLE, SWAP_DEADLINE_PASSED, SUBJECTS_CHANGED (refetch the list)
export async function completeSwapRequest(requestId) {
  const data = await mockOr(() => fake.completeRequest(requestId), () => apiClient.post(`/swap-requests/${requestId}/complete`))
  return { requestId: String(data.request._id ?? data.request.id), newGroup: data.newGroup ? toGroup(data.newGroup) : null }
}

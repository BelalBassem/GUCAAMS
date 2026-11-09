import * as fake from '../mocks/slotChanges.js'
import { toComponentGroup, toScheduleSessions } from '../utils/scheduleAdapters.js'
import { dayKey } from '../utils/timetable.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// Slot-change requests: an advising student asks to move one lecture,
// tutorial or lab of their review-ready schedule; staff compare and decide.
// Student: /requests (Loay, 40-42). Queue: /slot-change-requests (Alaa, 43-46).
// Review: /slot-change-requests/:requestId (Omar, 47-48).
//
// Contract status: PROPOSED with Karam, not agreed. Answers from
// mocks/slotChanges.js while VITE_USE_MOCKS=true.
//
//   slotChangeRequest:
//     { id, status (SLOT_CHANGE_STATUS),
//       student: { id, fullName, studentId, email }, advisor: { id, fullName, email } | null,
//       course: { id, code, name }, componentType ('LECTURE' | 'TUTORIAL' | 'LAB'),
//       currentGroup: group,   as toComponentGroup in utils/scheduleAdapters.js
//       note, submittedAt,
//       response: { note, decidedAt, decidedBy: { fullName, role }, replacementGroup: group | null } | null }
//
// Server shape: the same with `_id`, and groups as
//   { groupId, groupNumber, meetings: [{ day ('Sunday'), slot, room, weekPattern, instructors }],
//     maximumCapacity, assignedStudentCount, remainingCapacity }

const ref = (course) => ({ courseId: String(course.id ?? course._id), code: course.code, name: course.name })

export function toSlotChangeRequest(request) {
  const course = ref(request.course)
  const type = String(request.componentType).toUpperCase()
  return {
    id: String(request._id ?? request.id),
    status: toStatus(request.status),
    student: { ...request.student, id: String(request.student.id ?? request.student._id) },
    advisor: request.advisor ? { ...request.advisor, id: String(request.advisor.id ?? request.advisor._id) } : null,
    course: { id: course.courseId, code: course.code, name: course.name },
    componentType: type,
    currentGroup: toComponentGroup(request.currentGroup, course, type),
    note: request.note ?? '',
    submittedAt: request.submittedAt,
    response: request.response
      ? { ...request.response, replacementGroup: toComponentGroup(request.response.replacementGroup, course, type) }
      : null,
  }
}

// ---- Advising Student (own requests)

// GET /slot-change-requests/me/options   (req 40)
// What the student may ask to change: the courses of their review-ready
// schedule with each component's current group.
// Server:   { canRequest, lockedReason, advisingDeadline,
//             courses: [{ courseId, code, name, components: [{ type, group | null }] }] }
// Returns:  the same, groups as toComponentGroup
//           canRequest is false outside Ready for Student Review or after the advising deadline;
//           lockedReason says which
export async function getSlotChangeOptions() {
  const data = await mockOr(() => fake.getMyOptions(), () => apiClient.get('/slot-change-requests/me/options'))
  return {
    canRequest: Boolean(data.canRequest),
    lockedReason: data.lockedReason ?? null,
    advisingDeadline: data.advisingDeadline ?? null,
    courses: data.courses.map((course) => ({
      id: String(course.courseId), code: course.code, name: course.name,
      components: course.components.map((component) => ({ type: component.type, group: toComponentGroup(component.group, ref({ id: course.courseId, ...course }), component.type) })),
    })),
  }
}

// GET /slot-change-requests/me   (req 42)
// Server:   { requests: [request] }, newest first
// Returns:  [slotChangeRequest]
export async function getMySlotChangeRequests() {
  const data = await mockOr(() => fake.listMine(), () => apiClient.get('/slot-change-requests/me'))
  return data.requests.map(toSlotChangeRequest)
}

// POST /slot-change-requests   (req 41)
// The student never picks the new slot; staff do.
// Request:  { courseId, componentType, note }   note optional
// Server:   201 { request }
// Returns:  slotChangeRequest
// Errors:   409 NOT_IN_REVIEW, ADVISING_DEADLINE_PASSED, REQUEST_ALREADY_PENDING;
//           400 NO_CURRENT_SLOT (fieldErrors.componentType)
export async function createSlotChangeRequest({ courseId, componentType, note }) {
  const data = await mockOr(() => fake.createRequest({ courseId, componentType, note }), () => apiClient.post('/slot-change-requests', { courseId, componentType, note }))
  return toSlotChangeRequest(data.request)
}

// POST /slot-change-requests/:id/withdraw   (req 42)
// Server:   { request }   status WITHDRAWN
// Errors:   409 NOT_PENDING (only Pending can be withdrawn)
export async function withdrawSlotChangeRequest(requestId) {
  const data = await mockOr(() => fake.withdrawRequest(requestId), () => apiClient.post(`/slot-change-requests/${requestId}/withdraw`))
  return toSlotChangeRequest(data.request)
}

// ---- Advisor, Coordinator

// GET /slot-change-requests   (reqs 43-46)
// An Advisor gets their assigned students' requests, a Coordinator every
// request; the server filters. Pages search and filter in the browser.
// Server:   { requests: [request] }, oldest first
// Returns:  [slotChangeRequest]
export async function getSlotChangeRequests() {
  const data = await mockOr(() => fake.listRequests(), () => apiClient.get('/slot-change-requests'))
  return data.requests.map(toSlotChangeRequest)
}

// GET /slot-change-requests/:id   (reqs 47, 48)
// Server:   { request,
//             alternatives: [group + clashes: [{ code, type, day ('Sunday'), slot }]],   Pending only; [] otherwise
//             studentSessions: [timetable course, as GET /schedule/view sends it] }   the student's current schedule
// Returns:  { request: slotChangeRequest, alternatives: [group + clashes (day as 'SUN')], studentSessions }
export async function getSlotChangeRequest(requestId) {
  const data = await mockOr(() => fake.getRequest(requestId), () => apiClient.get(`/slot-change-requests/${requestId}`))
  const request = toSlotChangeRequest(data.request)
  const course = { courseId: request.course.id, code: request.course.code, name: request.course.name }
  return {
    request,
    alternatives: data.alternatives.map((group) => ({
      ...toComponentGroup(group, course, request.componentType),
      clashes: (group.clashes ?? []).map((clash) => ({ ...clash, day: dayKey(clash.day) })),
    })),
    studentSessions: toScheduleSessions(data.studentSessions),
  }
}

// POST /slot-change-requests/:id/approve   (req 47)
// Approval moves the student to exactly this group; the server rechecks seats
// and clashes. The schedule stays Ready for Student Review.
// Request:  { replacementGroupId, note }   note optional
// Server:   { request }
// Errors:   409 SEAT_TAKEN, SLOT_CLASH (refetch the request), NOT_PENDING; 400 INVALID_REPLACEMENT
export async function approveSlotChange(requestId, { replacementGroupId, note }) {
  const data = await mockOr(() => fake.approveRequest(requestId, { replacementGroupId, note }), () => apiClient.post(`/slot-change-requests/${requestId}/approve`, { replacementGroupId, note }))
  return toSlotChangeRequest(data.request)
}

// POST /slot-change-requests/:id/reject   (req 48)
// Request:  { note }
// Server:   { request }
// Errors:   409 NOT_PENDING
export async function rejectSlotChange(requestId, { note }) {
  const data = await mockOr(() => fake.rejectRequest(requestId, { note }), () => apiClient.post(`/slot-change-requests/${requestId}/reject`, { note }))
  return toSlotChangeRequest(data.request)
}

import * as fake from '../mocks/slotChanges.js'
import { toBuilderMeeting } from '../utils/advisingSchedule.js'
import { toComponentGroup } from '../utils/scheduleAdapters.js'
import { dayKey } from '../utils/timetable.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// Slot-change requests: an advising student asks to move one lecture,
// tutorial or lab of their review-ready schedule; staff compare and decide.
// Student: /requests (Loay, 40-42). Queue: /slot-change-requests (Alaa, 43-46).
// Review: /slot-change-requests/:requestId (Omar, 47-48).
//
// Contract status:
//   Student functions (40-42): agreed with Karam (read from
//     server/routes/slotChangeRequestRoutes.js and controllers/slotChangeRequestController.js,
//     12 Nov 2026). They always call the server.
//   Staff list and detail (43-47): agreed with Karam, who handed the backend to Omar
//     (server/controllers/slotChangeQueueController.js, 12 Nov 2026). They always call the server.
//   Decisions (48): PROPOSED, not built on the server; they answer from mocks/slotChanges.js
//     while VITE_USE_MOCKS=true.
//
//   slotChangeRequest:
//     { id, status (SLOT_CHANGE_STATUS),
//       student: { id, fullName, studentId, email }, advisor: { id, fullName, email } | null,
//       course: { id, code, name }, componentType ('LECTURE' | 'TUTORIAL' | 'LAB'),
//       currentSlots: [session],   the component's meetings when the request was sent
//       note, submittedAt, withdrawnAt,
//       response: { note, decidedAt, decidedBy: { fullName, role } | null,
//                   replacementSlots: [session] } | null }
//   session: one meeting in WeeklyTimetable shape (toBuilderMeeting in utils/advisingSchedule.js),
//     id = the server's opaque slotId
//
// Server meeting (as the advising builder serializes it):
//   { slotId, sourceTemplateId, sourceKind, offeringId, componentType, day ('sunday'), slot,
//     weekPattern, startTime, endTime, room, roomLocation, instructor, groupNumber, tutorialNumber, blockNumber }

const ref = (course) => ({ courseId: String(course.id ?? course._id ?? course.courseId), code: course.code, name: course.name })
const toSlots = (slots, course) => (slots ?? []).map((slot) => toBuilderMeeting(slot, course))

// Requests saved before individual meetings (and the staff fixtures) carry one
// whole group instead of a list of meetings.
const legacySlots = (group, course, type) => toComponentGroup(group, course, type)?.sessions ?? []

export function toSlotChangeRequest(request) {
  const course = ref(request.course)
  const type = String(request.componentType).toUpperCase()
  const response = request.response
  return {
    id: String(request._id ?? request.id),
    status: toStatus(request.status),
    student: { ...request.student, id: String(request.student.id ?? request.student._id) },
    advisor: request.advisor ? { ...request.advisor, id: String(request.advisor.id ?? request.advisor._id) } : null,
    course: { id: course.courseId, code: course.code, name: course.name },
    componentType: type,
    currentSlots: request.currentSlots?.length ? toSlots(request.currentSlots, course) : legacySlots(request.currentGroup, course, type),
    note: request.note ?? '',
    submittedAt: request.submittedAt,
    withdrawnAt: request.withdrawnAt ?? null,
    response: response
      ? {
          note: response.note ?? '',
          decidedAt: response.decidedAt ?? null,
          decidedBy: response.decidedBy ?? null,
          replacementSlots: response.replacementSlots?.length ? toSlots(response.replacementSlots, course) : legacySlots(response.replacementGroup, course, type),
        }
      : null,
  }
}

// ---- Advising Student (own requests)

// Refusals that mean the request window closed or the schedule changed: refetch the options.
export const SLOT_CHANGE_LOCKED_CODES = ['NO_ACTIVE_TERM', 'ADVISING_DEADLINE_PASSED', 'NOT_IN_REVIEW']
// The server's limit on the student's preference note (NOTE_MAX_LENGTH in the model).
export const SLOT_CHANGE_NOTE_MAX = 500

// GET /slot-change-requests/me/options   (req 40)
// What the student may ask to change now: every course of their review-ready
// schedule with each component's current meetings. courses is [] unless the
// schedule is Ready for Student Review.
// Server:   { canRequest, lockedCode (SLOT_CHANGE_LOCKED_CODES) | null, lockedReason | null, advisingDeadline,
//             courses: [{ courseId, code, name, components: [{ type, group: null, slots: [meeting] }] }] }
// Returns:  { canRequest, lockedCode, lockedReason, advisingDeadline,
//             courses: [{ id, code, name, components: [{ type, slots: [session] }] }] }
//           A component with no meetings (slots []) cannot be requested (400 NO_CURRENT_SLOT).
export async function getSlotChangeOptions() {
  const { data } = await apiClient.get('/slot-change-requests/me/options')
  return {
    canRequest: Boolean(data.canRequest),
    lockedCode: data.lockedCode ?? null,
    lockedReason: data.lockedReason ?? null,
    advisingDeadline: data.advisingDeadline ?? null,
    courses: (data.courses ?? []).map((raw) => {
      const course = ref(raw)
      return {
        id: course.courseId, code: course.code, name: course.name,
        components: (raw.components ?? []).map((component) => ({
          type: String(component.type).toUpperCase(),
          slots: component.slots ? toSlots(component.slots, course) : legacySlots(component.group, course, String(component.type).toUpperCase()),
        })),
      }
    }),
  }
}

// GET /slot-change-requests/me   (req 41)
// The student's requests in the active term, newest first. No active term: [].
// Server:   { requests: [request] }
// Returns:  [slotChangeRequest]
export async function getMySlotChangeRequests() {
  const { data } = await apiClient.get('/slot-change-requests/me')
  return data.requests.map(toSlotChangeRequest)
}

// POST /slot-change-requests   (req 40)
// The student names the course and component; the server copies its current
// meetings. The student never picks the new slot; staff do (48).
// Request:  { courseId, componentType, note }   note optional, at most 500 characters
// Server:   201 { request }
// Returns:  slotChangeRequest
// Errors:   409 NOT_IN_REVIEW, ADVISING_DEADLINE_PASSED, NO_ACTIVE_TERM, REQUEST_ALREADY_PENDING;
//           400 NO_CURRENT_SLOT (fieldErrors.componentType), INVALID_REQUEST
export async function createSlotChangeRequest({ courseId, componentType, note }) {
  const { data } = await apiClient.post('/slot-change-requests', { courseId, componentType, note })
  return toSlotChangeRequest(data.request)
}

// POST /slot-change-requests/:id/withdraw   (req 42)
// Only the student's own Pending request; allowed at any time while Pending.
// Server:   { request }   status WITHDRAWN
// Errors:   404 NOT_FOUND; 409 NOT_PENDING (approved, rejected or already withdrawn)
export async function withdrawSlotChangeRequest(requestId) {
  const { data } = await apiClient.post(`/slot-change-requests/${requestId}/withdraw`)
  return toSlotChangeRequest(data.request)
}

// ---- Advisor, Coordinator

// A server meeting in WeeklyTimetable shape, for meetings of any course (they carry their own course).
const toAnyMeeting = (raw) => toBuilderMeeting(raw, { courseId: raw.courseId, code: raw.courseCode, name: raw.courseName, offeringId: raw.offeringId })

// One row of the staff list.
function toQueueRow(row) {
  return {
    id: String(row.id),
    status: toStatus(row.status),
    student: row.student ? { ...row.student, id: String(row.student.id) } : null,
    advisor: row.advisor ? { ...row.advisor, id: String(row.advisor.id) } : null,
    course: { id: String(row.course.id), code: row.course.code, name: row.course.name },
    componentType: String(row.componentType).toUpperCase(),
    academicTerm: row.academicTerm ? { id: String(row.academicTerm.id), name: row.academicTerm.name } : null,
    submittedAt: row.submittedAt,
    decidedAt: row.decidedAt ?? null,
  }
}

// GET /slot-change-requests   (reqs 43-46)
// An Advisor gets the requests of the advising students currently assigned to
// them, a Coordinator every request; the server scopes, searches, filters and pages.
// Request:  params { search (student ID, student name or course code), status (SLOT_CHANGE_STATUS),
//                    advisorId (the student's current Advisor), courseId, fromDate, toDate ('YYYY-MM-DD',
//                    submission day in Cairo), page, limit (<= 100) }   all optional
// Server:   { requests: [{ id, status, student: { id, fullName, studentId, email }, advisor: { id, fullName, email } | null,
//             course: { id, code, name }, componentType, academicTerm: { id, name }, submittedAt, decidedAt }],
//             page, limit, total, filterOptions: { courses: [{ id, code, name }] } }   newest first
// Returns:  the same, ids as strings
// Errors:   400 INVALID_QUERY
// Contract: agreed with Karam (handed to Omar, 12 Nov 2026; server/controllers/slotChangeQueueController.js).
export async function getSlotChangeRequests(filters = {}) {
  const { data } = await apiClient.get('/slot-change-requests', { params: filters })
  return {
    requests: data.requests.map(toQueueRow),
    page: data.page,
    limit: data.limit,
    total: data.total,
    courses: (data.filterOptions?.courses ?? []).map((course) => ({ id: String(course.id), code: course.code, name: course.name })),
  }
}

// GET /slot-change-requests/:id   (reqs 46, 47)
// Assigned Advisor or Coordinator; anyone else gets 404 NOT_FOUND.
// Server:   { request: request + { draftId, academicTerm: { id, name } },
//             comparison: { draftStatus, offeringId, offeringPublished,
//               current: [meeting],        the component's meetings in the student's schedule now
//               schedule: [meeting],       every meeting of the student's schedule
//               alternatives: [meeting + { capacity, remainingCapacity,
//                 clashes: [{ slotId, courseCode, courseName, componentType, day, slot, weekPattern }] }] } | null }
//             meetings carry courseId, courseCode and courseName; comparison is null when the draft is gone
// Returns:  { request: slotChangeRequest + { draftId, academicTerm },
//             comparison: { draftStatus, offeringPublished, current, schedule: [session],
//               alternatives: [session + { capacity, remainingCapacity, clashes: [{ ...clash, day ('MON') }] }] } | null }
// Errors:   400 INVALID_ID, 404 NOT_FOUND
// Contract: agreed with Karam (handed to Omar, 12 Nov 2026).
export async function getSlotChangeRequest(requestId) {
  const { data } = await apiClient.get(`/slot-change-requests/${requestId}`)
  const comparison = data.comparison
  return {
    request: {
      ...toSlotChangeRequest(data.request),
      draftId: data.request.draftId ? String(data.request.draftId) : null,
      academicTerm: data.request.academicTerm ? { id: String(data.request.academicTerm.id), name: data.request.academicTerm.name } : null,
    },
    comparison: comparison
      ? {
          draftStatus: toStatus(comparison.draftStatus),
          offeringPublished: Boolean(comparison.offeringPublished),
          current: comparison.current.map(toAnyMeeting),
          schedule: comparison.schedule.map(toAnyMeeting),
          alternatives: comparison.alternatives.map((raw) => ({
            ...toAnyMeeting(raw),
            capacity: raw.capacity,
            remainingCapacity: raw.remainingCapacity,
            clashes: (raw.clashes ?? []).map((clash) => ({ ...clash, day: dayKey(clash.day.charAt(0).toUpperCase() + clash.day.slice(1)) })),
          })),
        }
      : null,
  }
}

// ---- Decisions (req 48): PROPOSED, not built on the server yet; answer from mocks/slotChanges.js.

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

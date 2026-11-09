import * as fake from '../mocks/extraHours.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// Extra-hours requests: an Advisor asks for hours above a student's allowance,
// a Coordinator decides. Hub tab Extra Hours (Loay, 83, 95, 96) and the queue
// /extra-hours-requests (Loay, 84-87).
//
// Contract status: PROPOSED with Mazen, not agreed. Answers from
// mocks/extraHours.js while VITE_USE_MOCKS=true.
//
// Rules: no extra hours on probation; at most 34 hours in total; at most 3
// above the allowance unless the student graduates within a year. Repeated
// course hour EGP 1,000, new course hour EGP 800. Approval alone does not
// activate the hours: the student still chooses how to pay (paymentService.js).
//
//   extraHoursRequest:
//     { id, student: { id, fullName, studentId, email }, advisor: { id, fullName, email } | null,
//       courses: [{ courseId, code, name, hours, repeated, pricePerHour, subtotal }],
//       totalHours, totalCost, note,
//       checks: [{ key, label, passed, message | null }],   the server's eligibility checks
//       decision (EXTRA_HOURS_DECISION), decisionNote, decidedAt, decidedBy: { fullName, role } | null,
//       settlementOption ('PAY_NOW' | 'NEXT_INSTALLMENT' | null),
//       settlementStatus (SETTLEMENT_STATUS | null),   null until approved
//       submittedAt }

export function toExtraHoursRequest(request) {
  return {
    id: String(request._id ?? request.id),
    student: { ...request.student, id: String(request.student.id ?? request.student._id) },
    advisor: request.advisor ? { ...request.advisor, id: String(request.advisor.id ?? request.advisor._id) } : null,
    courses: request.courses.map((course) => ({ ...course, courseId: String(course.courseId) })),
    totalHours: request.totalHours,
    totalCost: request.totalCost,
    note: request.note ?? '',
    checks: request.checks ?? [],
    decision: toStatus(request.decision),
    decisionNote: request.decisionNote ?? null,
    decidedAt: request.decidedAt ?? null,
    decidedBy: request.decidedBy ?? null,
    settlementOption: request.settlementOption ?? null,
    settlementStatus: request.settlementStatus ? toStatus(request.settlementStatus) : null,
    submittedAt: request.submittedAt,
  }
}

// GET /students/:studentId/extra-hours/options   (User id; Advisor, Coordinator; req 83)
// What the request form needs for its live checks.
// Server:   { probation, allowance, graduatingWithinYear, maxTotal (34), maxAboveAllowance (3, or null when graduating),
//             prices: { REPEATED: 1000, NEW: 800 },
//             courses: [{ courseId, code, name, creditHours, repeated }] }
// Returns:  the same
export async function getExtraHoursOptions(studentId) {
  const data = await mockOr(() => fake.getOptions(studentId), () => apiClient.get(`/students/${studentId}/extra-hours/options`))
  return { ...data, courses: data.courses.map((course) => ({ ...course, courseId: String(course.courseId) })) }
}

// GET /extra-hours-requests?studentId=   (reqs 84, 95)
// Without studentId: every request, for the Coordinator's queue. With it: one
// student's history, for the hub tab (Advisor, Coordinator).
// Server:   { requests: [request] }, newest first
// Returns:  [extraHoursRequest]
export async function getExtraHoursRequests({ studentId } = {}) {
  const data = await mockOr(() => fake.listRequests({ studentId }), () => apiClient.get('/extra-hours-requests', { params: studentId ? { studentId } : {} }))
  return data.requests.map(toExtraHoursRequest)
}

// GET /extra-hours-requests/:id   (req 85)
// Server:   { request }
// Returns:  extraHoursRequest
export async function getExtraHoursRequest(requestId) {
  const data = await mockOr(() => fake.getRequest(requestId), () => apiClient.get(`/extra-hours-requests/${requestId}`))
  return toExtraHoursRequest(data.request)
}

// POST /extra-hours-requests   (Advisor; req 83)
// Request:  { studentId, courses: [{ courseId, hours }], note }
// Server:   201 { request }
// Returns:  extraHoursRequest
// Errors:   409 PROBATION_NOT_ALLOWED, EXTRA_HOURS_LIMIT, REQUEST_ALREADY_PENDING; 400 NO_HOURS
export async function createExtraHoursRequest({ studentId, courses, note }) {
  const data = await mockOr(() => fake.createRequest({ studentId, courses, note }), () => apiClient.post('/extra-hours-requests', { studentId, courses, note }))
  return toExtraHoursRequest(data.request)
}

// POST /extra-hours-requests/:id/withdraw   (Advisor; req 96)
// Server:   { request }   decision WITHDRAWN
// Errors:   409 ALREADY_DECIDED (only before the Coordinator decides)
export async function withdrawExtraHoursRequest(requestId) {
  const data = await mockOr(() => fake.withdrawRequest(requestId), () => apiClient.post(`/extra-hours-requests/${requestId}/withdraw`))
  return toExtraHoursRequest(data.request)
}

// POST /extra-hours-requests/:id/approve   (Coordinator; reqs 86, 87)
// Approval creates a charge Awaiting Payment Choice; the hours are not active yet.
// Request:  { note }   optional
// Server:   { request }
// Errors:   409 ALREADY_DECIDED
export async function approveExtraHoursRequest(requestId, { note }) {
  const data = await mockOr(() => fake.decideRequest(requestId, 'APPROVED', note), () => apiClient.post(`/extra-hours-requests/${requestId}/approve`, { note }))
  return toExtraHoursRequest(data.request)
}

// POST /extra-hours-requests/:id/reject   (Coordinator; req 86)
// Request:  { note }
// Server:   { request }
// Errors:   409 ALREADY_DECIDED
export async function rejectExtraHoursRequest(requestId, { note }) {
  const data = await mockOr(() => fake.decideRequest(requestId, 'REJECTED', note), () => apiClient.post(`/extra-hours-requests/${requestId}/reject`, { note }))
  return toExtraHoursRequest(data.request)
}

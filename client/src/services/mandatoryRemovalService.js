import * as fake from '../mocks/removalRequests.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// Requests to take a course off an advising student's mandatory list.
// Advisor asks from the Mandatory Courses tab (Alaa, 64); Coordinator decides
// at /mandatory-removal-requests and /:requestId (Alaa, 65-69). The schedule
// builder shows each mandatory course's request state too (Omar).
//
// Contract status: PROPOSED with Mazen, not agreed. Answers from
// mocks/removalRequests.js while VITE_USE_MOCKS=true.
//
// Reason types: REMOVAL_REASONS in utils/statuses.js (makeup eligibility,
// more than 157 hours, restricted CS/Math/Physics pair). Approval removes the
// course from the mandatory list and from any unprocessed draft.
//
//   removalRequest:
//     { id, status (REQUEST_STATUS: PENDING, APPROVED, REJECTED),
//       student: { id, fullName, studentId, email }, advisor: { id, fullName, email } | null,
//       course: { id, code, name }, reasonType, explanation, submittedAt,
//       decision: { note, decidedAt, decidedBy: { fullName, role } } | null }

export function toRemovalRequest(request) {
  return {
    id: String(request._id ?? request.id),
    status: toStatus(request.status),
    student: { ...request.student, id: String(request.student.id ?? request.student._id) },
    advisor: request.advisor ? { ...request.advisor, id: String(request.advisor.id ?? request.advisor._id) } : null,
    course: { ...request.course, id: String(request.course.id ?? request.course._id) },
    reasonType: request.reasonType,
    explanation: request.explanation ?? '',
    submittedAt: request.submittedAt,
    decision: request.decision ?? null,
  }
}

// GET /mandatory-removal-requests?studentId=   (reqs 64, 65-67)
// Without studentId: every request, for the Coordinator's queue. With it: one
// student's requests, for the Mandatory Courses tab and the builder.
// Server:   { requests: [request] }, newest first
// Returns:  [removalRequest]
export async function getRemovalRequests({ studentId } = {}) {
  const data = await mockOr(() => fake.listRequests({ studentId }), () => apiClient.get('/mandatory-removal-requests', { params: studentId ? { studentId } : {} }))
  return data.requests.map(toRemovalRequest)
}

// GET /mandatory-removal-requests/:id   (req 68)
// Server:   { request }
export async function getRemovalRequest(requestId) {
  const data = await mockOr(() => fake.getRequest(requestId), () => apiClient.get(`/mandatory-removal-requests/${requestId}`))
  return toRemovalRequest(data.request)
}

// POST /mandatory-removal-requests   (Advisor; req 64)
// Request:  { studentId, courseId, reasonType, explanation }
// Server:   201 { request }
// Errors:   409 NOT_MANDATORY, REQUEST_ALREADY_PENDING;
//           400 INVALID_REASON / EXPLANATION_REQUIRED (fieldErrors.reasonType / explanation)
export async function createRemovalRequest({ studentId, courseId, reasonType, explanation }) {
  const body = { studentId, courseId, reasonType, explanation }
  const data = await mockOr(() => fake.createRequest(body), () => apiClient.post('/mandatory-removal-requests', body))
  return toRemovalRequest(data.request)
}

// POST /mandatory-removal-requests/:id/approve   (Coordinator; req 69)
// Request:  { note }
// Server:   { request }
// Errors:   409 NOT_PENDING
export async function approveRemovalRequest(requestId, { note }) {
  const data = await mockOr(() => fake.decideRequest(requestId, 'APPROVED', note), () => apiClient.post(`/mandatory-removal-requests/${requestId}/approve`, { note }))
  return toRemovalRequest(data.request)
}

// POST /mandatory-removal-requests/:id/reject   (Coordinator; req 69)
// Request:  { note }
// Server:   { request }
// Errors:   409 NOT_PENDING
export async function rejectRemovalRequest(requestId, { note }) {
  const data = await mockOr(() => fake.decideRequest(requestId, 'REJECTED', note), () => apiClient.post(`/mandatory-removal-requests/${requestId}/reject`, { note }))
  return toRemovalRequest(data.request)
}

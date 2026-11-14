import apiClient from './apiClient.js'
import { idOf } from '../utils/advisingSchedule.js'
import { toExtraHoursRequest } from '../utils/extraHours.js'
export { toExtraHoursRequest } from '../utils/extraHours.js'

// Agreed #83/#87 contract, 12 Nov 2026. Real APIs, including when mocks are
// enabled elsewhere. Prices, identity, eligibility and payment are server-owned.
export async function getExtraHoursOptions(draftId) {
  const { data } = await apiClient.get(`/advising-schedules/${draftId}/extra-hours/options`)
  return { ...data, courses: data.courses.map((line) => ({ ...line, courseId: idOf(line.courseId), offeringId: idOf(line.offeringId) })) }
}
export async function getDraftExtraHoursRequests(draftId) {
  const { data } = await apiClient.get(`/advising-schedules/${draftId}/extra-hours-requests`)
  return data.requests.map(toExtraHoursRequest)
}
// GET /extra-hours-requests   (Coordinator; reqs 84-86)
// Request:  params { search (student ID, partial and case-insensitive), status (Coordinator decision:
//                    PENDING | APPROVED | REJECTED), advisorId (requesting Advisor),
//                    settlementOption (PAY_NOW | NEXT_INSTALLMENT), settlementStatus (SETTLEMENT_STATUS),
//                    page, limit (<= 100) }   all optional
// Server:   { requests: [request + { settlementOption | null, settlementStatus | null }], total, page, limit }
//           newest first. Settlement comes from the payment record: approved and unpaid is
//           AWAITING_PAYMENT_CHOICE, paid is PAY_NOW / PAID; other values match nothing until
//           installment deferral and refunds exist (Mariam, 88-102).
// Errors:   400 INVALID_REQUEST
// Contract: agreed, implemented by Omar 12 Nov 2026 (server/controllers/extraHoursRequestController.js).
export async function getExtraHoursRequests(filters = {}) {
  const { data } = await apiClient.get('/extra-hours-requests', { params: filters })
  return { ...data, requests: data.requests.map(toExtraHoursRequest) }
}
export async function getExtraHoursRequest(id) {
  const { data } = await apiClient.get(`/extra-hours-requests/${id}`)
  return toExtraHoursRequest(data.request)
}
export async function createExtraHoursRequest({ draftId, courses, note }) {
  const { data } = await apiClient.post(`/advising-schedules/${draftId}/extra-hours-requests`, { courses, note })
  return toExtraHoursRequest(data.request)
}
// POST /extra-hours-requests/:id/withdraw   (no body; req 96)
// Only the student's currently assigned Advisor, and only while the request is Pending
// (before the Coordinator decides). Status becomes WITHDRAWN with withdrawnBy/withdrawnAt.
// Server:   { request }
// Errors:   409 NOT_PENDING (already decided or withdrawn); 403 not the assigned Advisor;
//           404 EXTRA_HOURS_NOT_FOUND
// Contract: agreed, read from server/controllers/extraHoursRequestController.js (14 Nov 2026).
export async function withdrawExtraHoursRequest(id) {
  const { data } = await apiClient.post(`/extra-hours-requests/${id}/withdraw`)
  return toExtraHoursRequest(data.request)
}
export async function approveExtraHoursRequest(id, { note }) {
  const { data } = await apiClient.post(`/extra-hours-requests/${id}/approve`, { note })
  return toExtraHoursRequest(data.request)
}
export async function rejectExtraHoursRequest(id, { note }) {
  const { data } = await apiClient.post(`/extra-hours-requests/${id}/reject`, { note })
  return toExtraHoursRequest(data.request)
}

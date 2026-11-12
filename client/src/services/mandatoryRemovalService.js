import apiClient from './apiClient.js'
import { idOf } from '../utils/advisingSchedule.js'

// #64–69 API (Mazen/Belal), 12 Nov 2026: mandatory scheduling exemptions
// for the draft's term only. Retain existing removal endpoint names. No mocks.
export const toRemovalRequest = (raw) => ({
  ...raw,
  id: idOf(raw),
  draftId: idOf(raw.draftId),
  student: raw.student && { ...raw.student, id: idOf(raw.student) },
  advisor: raw.advisor && { ...raw.advisor, id: idOf(raw.advisor) },
  course: raw.course && { ...raw.course, id: idOf(raw.course) },
  academicTerm: raw.academicTerm && { ...raw.academicTerm, id: idOf(raw.academicTerm) },
})
// GET /mandatory-removal-requests?search=&status=&advisorId=&fromDate=&toDate=&page=&limit=
// Coordinator only. Server pagination -> {requests,page,limit,total}.
export async function getRemovalRequests(filters = {}) {
  const { data } = await apiClient.get('/mandatory-removal-requests', { params: filters })
  return { ...data, requests: data.requests.map(toRemovalRequest) }
}
// GET /advising-schedules/:draftId/mandatory-removal-requests. Assigned Advisor/Coordinator.
export async function getDraftRemovalRequests(draftId) {
  const { data } = await apiClient.get(`/advising-schedules/${draftId}/mandatory-removal-requests`)
  return data.requests.map(toRemovalRequest)
}
// GET /mandatory-removal-requests/:id -> reason, evidence and recorded decision.
export async function getRemovalRequest(id) {
  const { data } = await apiClient.get(`/mandatory-removal-requests/${id}`)
  return toRemovalRequest(data.request)
}
// POST /advising-schedules/:draftId/mandatory-removal-requests {courseId,reason}.
// Create is unpopulated: refetch the scoped reader for display.
export async function createRemovalRequest({ draftId, courseId, reason }) {
  const { data } = await apiClient.post(`/advising-schedules/${draftId}/mandatory-removal-requests`, { courseId, reason })
  return { id: idOf(data.request), status: data.request.status }
}
// POST /mandatory-removal-requests/:id/{approve|reject} {note}, nonempty <=1000.
export async function approveRemovalRequest(id, { note }) {
  const { data } = await apiClient.post(`/mandatory-removal-requests/${id}/approve`, { note })
  return toRemovalRequest(data.request)
}
export async function rejectRemovalRequest(id, { note }) {
  const { data } = await apiClient.post(`/mandatory-removal-requests/${id}/reject`, { note })
  return toRemovalRequest(data.request)
}

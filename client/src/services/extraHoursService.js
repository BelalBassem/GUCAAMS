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
export async function approveExtraHoursRequest(id, { note }) {
  const { data } = await apiClient.post(`/extra-hours-requests/${id}/approve`, { note })
  return toExtraHoursRequest(data.request)
}
export async function rejectExtraHoursRequest(id, { note }) {
  const { data } = await apiClient.post(`/extra-hours-requests/${id}/reject`, { note })
  return toExtraHoursRequest(data.request)
}

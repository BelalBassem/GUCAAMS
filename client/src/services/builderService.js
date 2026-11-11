import apiClient from './apiClient.js'
import { toBuilderResponse, toCourseOptions, toBuilderMeeting } from '../utils/advisingSchedule.js'

// Agreed with Belal/Mazen/Habiba, 12 Nov 2026. Real #62–80 APIs regardless
// of VITE_USE_MOCKS. Credits and eligibility are always server-owned.
// GET /advising-schedules?studentId= -> builder response or {schedule:null}.
export async function getAdvisingSchedule(studentId) {
  const { data } = await apiClient.get('/advising-schedules', { params: { studentId } })
  return toBuilderResponse(data)
}
// GET /advising-schedules/:id -> selections, validation, exact-term preferences.
export async function getAdvisingScheduleById(id) {
  const { data } = await apiClient.get(`/advising-schedules/${id}`)
  return toBuilderResponse(data)
}
// POST {studentId}; identity-only creation, then resume before editing.
export async function createAdvisingSchedule(studentId) {
  const { data } = await apiClient.post('/advising-schedules', { studentId })
  return getAdvisingScheduleById(data.schedule._id ?? data.schedule.id)
}
// GET /:id/course-options -> mandatory, nonMandatory, elective, electiveRequirement.
export async function getCourseOptions(id) {
  const { data } = await apiClient.get(`/advising-schedules/${id}/course-options`)
  return toCourseOptions(data)
}
// GET /:id/courses/:offeringId/slots -> individual published meetings, physical seats.
export async function getSlotOptions(id, course) {
  const { data } = await apiClient.get(`/advising-schedules/${id}/courses/${course.offeringId}/slots`)
  return { ...data, slots: data.slots.map((slot) => toBuilderMeeting(slot, course)) }
}
// PUT same path {slotIds,expectedRevision}; whole-course replacement, [] removes.
export async function saveCourseSlots(id, offeringId, slotIds, expectedRevision) {
  const { data } = await apiClient.put(`/advising-schedules/${id}/courses/${offeringId}/slots`, { slotIds, expectedRevision })
  return toBuilderResponse(data)
}
// GET /:id/validation -> {valid,issues,creditHours,revision}.
export async function getScheduleValidation(id) {
  const { data } = await apiClient.get(`/advising-schedules/${id}/validation`)
  return data
}
// POST /:id/ready-for-review {expectedRevision}; staff editing remains enabled.
export async function markScheduleReady(id, expectedRevision) {
  const { data } = await apiClient.post(`/advising-schedules/${id}/ready-for-review`, { expectedRevision })
  return toBuilderResponse(data)
}

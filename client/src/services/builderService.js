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

// Agreed with Belal, 13 Nov 2026 (advisingScheduleService.js processBuilder / reopenBuilder;
// test/req81_82.test.js). Assigned Advisor or Coordinator. Both return the builder response
// plus `unchanged`, and both write a schedule-activity entry (123-126).

// The pending work that blocks processing (409 PROCESSING_BLOCKED, error.details.blockers).
export const PROCESSING_BLOCKERS = {
  SLOT_CHANGE_PENDING: 'SLOT_CHANGE_PENDING',
  MANDATORY_REMOVAL_PENDING: 'MANDATORY_REMOVAL_PENDING',
  EXTRA_HOURS_PENDING: 'EXTRA_HOURS_PENDING',
  EXTRA_HOURS_PAYMENT_PENDING: 'EXTRA_HOURS_PAYMENT_PENDING',
}

// POST /:id/process {expectedRevision}   (req 81)
// Only from Ready for Student Review. Validation runs again on the server. Afterwards the
// schedule is final: the student sees and downloads it, edits and Ready are refused
// (409 SCHEDULE_NOT_EDITABLE) and no new slot-change request can be sent.
// Repeating on a processed schedule changes nothing.
// Errors:   409 SCHEDULE_NOT_READY; PROCESSING_BLOCKED with details.blockers [{ code (PROCESSING_BLOCKERS),
//           message, count }], every blocker at once; SCHEDULE_INVALID with details.issues;
//           SCHEDULE_CHANGED (stale revision); DRAFT_TERM_ARCHIVED; 403 NOT_ASSIGNED_ADVISOR
export async function processSchedule(id, expectedRevision) {
  const { data } = await apiClient.post(`/advising-schedules/${id}/process`, { expectedRevision })
  return toBuilderResponse(data)
}

// POST /:id/reopen {expectedRevision, reason}   (req 82)
// Only from Processed. Back to Draft and hidden from the student until it is marked Ready
// again; selected meetings and seats stay. The reason is required (trimmed, no length limit)
// and is kept in the activity history.
// Errors:   409 SCHEDULE_NOT_PROCESSED, SCHEDULE_CHANGED, DRAFT_TERM_ARCHIVED; 400 INVALID_REQUEST (no reason)
export async function reopenSchedule(id, expectedRevision, reason) {
  const { data } = await apiClient.post(`/advising-schedules/${id}/reopen`, { expectedRevision, reason })
  return toBuilderResponse(data)
}

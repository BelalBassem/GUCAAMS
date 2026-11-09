import * as fake from '../mocks/activity.js'
import apiClient, { mockOr } from './apiClient.js'
import { toRole } from './authService.js'

// Schedule activity history: /activity-history and the hub's Activity tab
// (Alaa, 123-126). Coordinators and Administrators.
//
// Contract status: PROPOSED with Belal, not agreed. Answers from
// mocks/activity.js while VITE_USE_MOCKS=true. The schedule builder's
// actions are recorded there too while mocks are on.
//
//   activityEntry:
//     { id, student: { id, fullName, studentId },
//       action (SCHEDULE_ACTIONS value), version,
//       staff: { fullName, email, role (ROLES value) },
//       at (ISO date-time), reason | null }   reason is the reopening reason

// GET /schedule-activity?studentId=   (reqs 123-126)
// Without studentId: every entry. Pages filter by action and date range,
// search by student ID, staff name or email, and export in the browser.
// Server:   { entries: [{ _id, student, action, version, staff: { fullName, email, role }, at, reason }] }, newest first
// Returns:  [activityEntry]
export async function getScheduleActivity({ studentId } = {}) {
  const data = await mockOr(() => fake.listActivity({ studentId }), () => apiClient.get('/schedule-activity', { params: studentId ? { studentId } : {} }))
  return data.entries.map((entry) => ({
    id: String(entry._id ?? entry.id),
    student: { ...entry.student, id: String(entry.student.id ?? entry.student._id) },
    action: entry.action,
    version: entry.version,
    staff: { ...entry.staff, role: toRole(entry.staff.role) },
    at: entry.at,
    reason: entry.reason ?? null,
  }))
}

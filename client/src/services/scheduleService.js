import { mockUserIdFor } from '../mocks/users.js'
import { MOCK_SCHEDULES, MOCK_STUDENT_SCHEDULES, MOCK_SWAP_GROUPS, NO_SCHEDULE } from '../mocks/schedules.js'
import apiClient, { USE_MOCKS, mockResponse, readSession } from './apiClient.js'

// Contract status for every function in this file: proposed (Mariam).

// GET /schedules/me
// The signed-in student's weekly schedule and registered courses for the
// current term (reqs 31, 32, 33).
// Response: {
//   available,   false while there is nothing the student may see: an advising
//                student whose schedule is Not Started or Draft, or a normal
//                student with no group yet. `sessions` and `courses` are then empty.
//   processed,   true once the schedule is processed; download and print (req 49)
//                are offered only then
//   status,      workflow status (utils/statuses.js)
//   term: { season, year },
//   group,       study group ('T7'), or null
//   updatedAt,   ISO date-time
//   sessions: [{ id, day ('SAT'...'THU'), slot (1-5), code, name, type ('LECTURE' | 'TUTORIAL' | 'LAB'), group, room }],
//   courses: [{ code, name, creditHours, type ('CORE' | 'ELECTIVE' | 'HUMA'), instructors: [fullName] }],
// }
export async function getMySchedule() {
  if (USE_MOCKS) {
    return mockResponse(MOCK_SCHEDULES[mockUserIdFor(readSession()?.user)] ?? NO_SCHEDULE)
  }
  const { data } = await apiClient.get('/schedules/me')
  return data
}

// GET /schedules/me/swap-groups
// Groups in the same term whose course codes exactly match the signed-in
// normal student's, each with its complete weekly schedule (req 34).
// Response: { groups: [{ group ('T9'), sessions: [same shape as getMySchedule] }] }
export async function getEligibleSwapGroups() {
  if (USE_MOCKS) {
    return mockResponse({ groups: MOCK_SWAP_GROUPS[mockUserIdFor(readSession()?.user)] ?? [] })
  }
  const { data } = await apiClient.get('/schedules/me/swap-groups')
  return data
}

// GET /students/:studentId/schedule
// A student's schedule as staff see it (req 31): advisors and coordinators see
// an advising student's draft, review-ready or processed schedule;
// administrators see the same, read-only.
// Response: same as getMySchedule, plus
//   visibleToStudent,   false while the student can't see it yet (a draft)
//   updatedBy,          full name of whoever saved it last
// `available` is false when no schedule has been started.
export async function getStudentSchedule(studentId) {
  if (USE_MOCKS) {
    return mockResponse(MOCK_STUDENT_SCHEDULES[studentId] ?? { ...NO_SCHEDULE, visibleToStudent: false, updatedBy: null })
  }
  const { data } = await apiClient.get(`/students/${studentId}/schedule`)
  return data
}

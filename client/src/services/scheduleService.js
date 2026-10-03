import { MOCK_SCHEDULES, NO_SCHEDULE } from '../mocks/schedules.js'
import apiClient, { USE_MOCKS, mockResponse, readSession } from './apiClient.js'

// Contract status for every function in this file: proposed (Mariam).

// GET /schedules/me
// The signed-in student's weekly schedule for the current term (req 31).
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
//   courses: [{ code, name, creditHours }],
// }
export async function getMySchedule() {
  if (USE_MOCKS) {
    return mockResponse(MOCK_SCHEDULES[readSession()?.user?.id] ?? NO_SCHEDULE)
  }
  const { data } = await apiClient.get('/schedules/me')
  return data
}

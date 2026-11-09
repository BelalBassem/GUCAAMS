import * as fake from '../mocks/advisingSummary.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// The advising summary of one advising student: the Overview tab's summary
// card (Alaa, 59) and the bachelor-project button in the builder (Omar, 60).
//
// Contract status: PROPOSED with Mazen, not agreed. Answers from
// mocks/advisingSummary.js while VITE_USE_MOCKS=true. Everything is
// calculated by the server and read-only:
//   allowance 34 h semesters 3-4, 30 h 5-6, 28 h 7, 24 h from 8; probation
//   25% less, rounded up, never increased; bachelor eligibility needs every
//   semester 1-6 course and all English including RPW, with one or two failed
//   semester 1-6 courses still eligible.

// GET /students/:studentId/advising-summary   (User id; Advisor, Coordinator, Administrator)
// Server:   { advisingReasons: [ADVISING_REASONS value],
//             allowance: { semester, base, probation, allowed },
//             scheduleStatus (ADVISING_STATUS value),
//             bachelorEligibility: { eligible, missing: [text] } }
// Returns:  the same
// Errors:   400 not an advising student; 404 no such student
export async function getAdvisingSummary(studentId) {
  const data = await mockOr(() => fake.getSummary(studentId), () => apiClient.get(`/students/${studentId}/advising-summary`))
  return { ...data, scheduleStatus: toStatus(data.scheduleStatus) }
}

import apiClient from './apiClient.js'

// Contract status for every function in this file: agreed with Menna (read
// from server/controllers/advisorController.js and advisingStudentController.js).
// Every function calls the server. All endpoints here are for coordinators.
//
// An advisor is a staff account added to the advising system: adding one turns
// its role from 'staff' into 'advisor', and removing or deactivating it turns
// it back (Menna, 8 Oct 2026).
//
//   advisor:
//     { id (User id), fullName, email,
//       isActive,   false when the whole account is deactivated
//       isMember }  true while the account is in the advising system (its role is 'advisor')

const toAdvisor = (advisor) => ({
  id: String(advisor.id),
  fullName: advisor.fullName,
  email: advisor.email,
  isActive: advisor.isActive,
  isMember: advisor.role === 'advisor',
})

// GET /advisors
// The advisors currently in the advising system (reqs 11, 12, 14).
// Server:   { advisors: [{ id, fullName, email, role, isActive }] }
// Returns:  [advisor], by full name
export async function getAdvisors() {
  const { data } = await apiClient.get('/advisors')
  return data.advisors.map(toAdvisor)
}

// GET /advisors/lookup?email=
// Finds a staff account by GUC email, so the full name can be shown before it
// is added as an advisor (req 11). Answers for staff and for advisors alike.
// Server:   { advisor }
// Returns:  advisor
// Errors:   400 not a staff email, or the account is not a staff member's or an advisor's;
//           404 no account has this email
export async function lookupAdvisor(email) {
  const { data } = await apiClient.get('/advisors/lookup', { params: { email } })
  return toAdvisor(data.advisor)
}

// POST /advisors   { email }
// Adds an existing staff account to the advising system, as an advisor (req 11).
// The server emails the advisor (req 13); the advisor is added even when that email fails.
// Server:   201 { advisor, emailSent }
// Returns:  { advisor, emailSent }
// Errors:   400, 404 as lookupAdvisor; 409 the account is deactivated, or the
//           advisor is already in the advising system
export async function addAdvisor(email) {
  const { data } = await apiClient.post('/advisors', { email })
  return { advisor: toAdvisor(data.advisor), emailSent: data.emailSent }
}

// DELETE /advisors/:email
// Removes an advisor from the advising system (req 12). The account stays, as
// staff, with its past actions; the advisor's current students become unassigned.
// Server:   { advisor, unassignedStudents: [{ id, fullName, email, studentId }], emailSent }
// Returns:  { advisor, unassignedStudents, emailSent }
// Errors:   400, 404 as lookupAdvisor; 409 the advisor is not in the advising system
export async function removeAdvisor(email) {
  const { data } = await apiClient.delete(`/advisors/${encodeURIComponent(email)}`)
  return { advisor: toAdvisor(data.advisor), unassignedStudents: data.unassignedStudents, emailSent: data.emailSent }
}

// PUT /advising-students/:studentId/advisor   { advisorId }
// Assigns or reassigns an advising student's advisor (req 14). Both ids are
// User ids. The student's schedule, requests, plans and advisor history stay.
// Server:   { student: { id, fullName, email, studentId, assignedAdvisor: { id, fullName, email } },
//             previousAdvisor: { id, fullName, email } | null }
// Returns:  { assignedAdvisor, previousAdvisor }
// Errors:   400 the student is not an advising student; 404 student or advisor
//           not found; 409 the advisor is deactivated or not in the advising
//           system, the student already has this advisor, or the advisor was
//           changed by someone else meanwhile
export async function assignAdvisor({ studentId, advisorId }) {
  const { data } = await apiClient.put(`/advising-students/${studentId}/advisor`, { advisorId })
  return { assignedAdvisor: data.student.assignedAdvisor, previousAdvisor: data.previousAdvisor }
}

// DELETE /advising-students/:studentId/advisor { advisorId }
// Removes this student's confirmed advisor assignment. The expected advisor ID
// prevents a stale confirmation from removing a different assignment.
export async function unassignAdvisor({ studentId, advisorId }) {
  const { data } = await apiClient.delete(`/advising-students/${studentId}/advisor`, { data: { advisorId } })
  return { assignedAdvisor: data.student.assignedAdvisor, previousAdvisor: data.previousAdvisor, removed: data.removed }
}

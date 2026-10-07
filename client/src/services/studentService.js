import { majorCode } from '../utils/formatters.js'
import { STUDENT_TYPES } from '../utils/roles.js'
import { ACCOUNT_STATUS } from '../utils/statuses.js'
import apiClient from './apiClient.js'
import { toStatus } from './authService.js'

// Contract status for every function in this file: agreed with Karam (read
// from server/controllers/userController.js) and, for the advising-student
// functions, with Menna (server/controllers/advisingStudentController.js).
// Every function calls the server.
//
//   student:
//     { id (User id), fullName, email, studentId,
//       studentType ('NORMAL' | 'ADVISING'), major (code), majorId, currentSemester,
//       academicStanding,   an ACADEMIC_STANDING value, or the server's text when it names none
//       assignedAdvisor,    { id, fullName, email }, or null (always null for a normal student)
//       workflowStatus,     calculated by the server; null for a normal student with no schedule
//       blockingStep,       text, or null
//       accountStatus ('ACTIVE' | 'INACTIVE'), updatedAt (ISO) }

const toStudent = (student) => ({
  id: String(student.id),
  fullName: student.fullName,
  email: student.email,
  studentId: student.studentId,
  studentType: student.studentType,
  major: student.major ? majorCode(student.major) : null,
  majorId: student.majorId,
  currentSemester: student.currentSemester,
  academicStanding: toStatus(student.academicStanding),
  assignedAdvisor: student.assignedAdvisor ? { ...student.assignedAdvisor, id: String(student.assignedAdvisor.id) } : null,
  workflowStatus: student.workflowStatus,
  blockingStep: student.blockingStep,
  accountStatus: student.accountStatus,
  updatedAt: student.updatedAt,
})

// GET /users/students
// Every student, normal and advising, active or not, with the current
// scheduling workflow status (reqs 6-9). Coordinators and administrators only.
// The server can search (?q=); the pages search and filter in the browser, so
// the whole list is read once.
// Server:   [{ id, fullName, email, studentId, studentType, major (name), majorId, currentSemester,
//             academicStanding (free text), assignedAdvisor, accountStatus, workflowStatus,
//             blockingStep, updatedAt }]
// Returns:  [student], by full name
// Errors:   403 the signed-in user is not a coordinator or an administrator
export async function getStudents() {
  const { data } = await apiClient.get('/users/students')
  return data.map(toStudent)
}

// GET /users/students/:id   (User id)
// One student's details (req 9). Coordinators and administrators only.
// Server:   the fields of a getStudents row, plus
//             advisorHistory: [{ advisor, assignedAt, assignedBy, endedAt, endedBy, endReason }],
//             schedule: { id, term: { id, name }, semester, studyGroupNumber, status, assignedBy, assignedAt, updatedAt } | null,
//             createdAt
// Returns:  student, plus advisorHistory and schedule as the server sends them
// Errors:   400 not a valid id; 403 not a coordinator or an administrator; 404 no such student
export async function getStudent(studentId) {
  const { data } = await apiClient.get(`/users/students/${studentId}`)
  return { ...toStudent(data), advisorHistory: data.advisorHistory ?? [], schedule: data.schedule ?? null }
}

// The server's "no pending requests" marker; the app shows an empty list instead.
const NO_PENDING_REQUEST = 'NONE'

// GET /advising-students
// Every advising student, including those assigned to other advisors
// (reqs 50-53). Advisors who are members of the advising system only. The
// server can search and filter (?search=, advisorId, majorId, advisingReason,
// scheduleStatus, pendingRequestType); the page does both in the browser, so
// the whole list is read once.
// Server:   { students: [{ id, fullName, email, studentId, major (name), majorId, currentSemester,
//             scheduleStatus (free text), assignedAdvisor, advisingReasons, pendingRequestTypes,
//             workflowStatus, blockingStep, updatedAt }] }
// Returns:  [student, plus advisingReasons (ADVISING_REASONS values) and pendingRequestTypes]
//           academicStanding and accountStatus are null: this list does not carry them.
// Errors:   403 not an advisor, or an advisor removed from the advising system
export async function getAdvisingStudents() {
  const { data } = await apiClient.get('/advising-students')
  return data.students.map((student) => ({
    ...toStudent({ ...student, studentType: STUDENT_TYPES.ADVISING, academicStanding: null, accountStatus: null }),
    advisingReasons: student.advisingReasons ?? [],
    pendingRequestTypes: (student.pendingRequestTypes ?? []).filter((type) => type !== NO_PENDING_REQUEST),
  }))
}

// GET /advising-students/filter-options
// The advisors and request types the Advising Students filters offer (req 52).
// Server:   { advisors: [{ id, fullName, email }], majors: [{ id, name }], advisingReasons: [{ value, label }],
//             scheduleStatuses: [text], pendingRequestTypes: [{ value, label }] }
// Returns:  { advisors: [{ value (User id), label }], pendingRequestTypes: [{ value, label }] }
// Errors:   as getAdvisingStudents
export async function getAdvisingFilterOptions() {
  const { data } = await apiClient.get('/advising-students/filter-options')
  return {
    advisors: data.advisors.map((advisor) => ({ value: String(advisor.id), label: advisor.fullName })),
    pendingRequestTypes: data.pendingRequestTypes.filter((type) => type.value !== NO_PENDING_REQUEST),
  }
}

// PATCH /users/:id/status   (User id of any account, student or not)
// Activates or deactivates an account (req 10). Administrators only. Nothing
// is deleted; a deactivated account is refused at sign-in and on its next request.
// Request:  { isActive }
// Server:   { id, fullName, email, role, isActive, accountStatus }
// Returns:  { id, accountStatus }   an ACCOUNT_STATUS value
// Errors:   400 an administrator deactivating their own account; 403 not an administrator; 404 no such user
export async function setAccountStatus(userId, status) {
  const { data } = await apiClient.patch(`/users/${userId}/status`, { isActive: status === ACCOUNT_STATUS.ACTIVE })
  return { id: String(data.id), accountStatus: data.accountStatus }
}

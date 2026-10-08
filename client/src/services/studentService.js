import { majorCode } from '../utils/formatters.js'
import { STUDENT_TYPES } from '../utils/roles.js'
import { ACCOUNT_STATUS, NORMAL_STATUS, statusLabel } from '../utils/statuses.js'
import apiClient from './apiClient.js'
import { toRole, toStatus } from './authService.js'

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
//       workflowStatus,     calculated by the server: 'NO_SCHEDULE_YET' or 'SCHEDULE_ASSIGNED' so far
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

const toAdvisingStudent = (student) => ({
  ...toStudent({ ...student, studentType: STUDENT_TYPES.ADVISING, academicStanding: null, accountStatus: null }),
  advisingReasons: student.advisingReasons ?? [],
  pendingRequestTypes: student.pendingRequestTypes ?? [],
  // A student with no stored status is filtered by the calculated one ('Not Started').
  scheduleStatus: student.scheduleStatus ?? (student.workflowStatus ? statusLabel(student.workflowStatus) : null),
})

// GET /advising-students
// Every advising student, including those assigned to other advisors
// (reqs 50-53). Advisors who are members of the advising system only. The
// server can search and filter (?search=, advisorId, majorId, advisingReason,
// scheduleStatus, pendingRequestType); the page does both in the browser, so
// the whole list is read once.
// Server:   { students: [{ id, fullName, email, studentId, major (name), majorId, currentSemester,
//             scheduleStatus (free text), assignedAdvisor, advisingReasons, pendingRequestTypes,
//             workflowStatus, blockingStep, updatedAt }] }
// Returns:  [student, plus
//             advisingReasons (ADVISING_REASONS values),
//             pendingRequestTypes (values from the filter options; ['NONE'] when nothing is pending),
//             scheduleStatus (the stored text, 'Draft', or the workflow status's name when none is stored;
//               what the Schedule status filter matches)]
//           academicStanding and accountStatus are null: this list does not carry them.
// Errors:   403 not an advisor, or an advisor removed from the advising system
export async function getAdvisingStudents() {
  const { data } = await apiClient.get('/advising-students')
  return data.students.map(toAdvisingStudent)
}

// GET /advising-students/:id   (User id)
// One advising student's advising details (req 53). Any advisor in the
// advising system may open any advising student, their own or not.
// Server:   { student: a getAdvisingStudents row, plus studentType ('ADVISING') }
// Returns:  one getAdvisingStudents item
// Errors:   400 not a valid id; 403 as getAdvisingStudents; 404 no such advising student
export async function getAdvisingStudent(studentId) {
  const { data } = await apiClient.get(`/advising-students/${studentId}`)
  return toAdvisingStudent(data.student)
}

// GET /advising-students/filter-options
// What the Advising Students filters offer (req 52), each as FilterBar options.
// Server:   { advisors: [{ id, fullName, email }], majors: [{ id, name }], advisingReasons: [{ value, label }],
//             scheduleStatuses: [text], pendingRequestTypes: [{ value, label }] }
// Returns:  { advisors (by User id), majors (by Major id, the programme code as label),
//             scheduleStatuses (by the server's text), pendingRequestTypes ('NONE' included) }, each [{ value, label }]
// Errors:   as getAdvisingStudents
export async function getAdvisingFilterOptions() {
  const { data } = await apiClient.get('/advising-students/filter-options')
  return {
    advisors: data.advisors.map((advisor) => ({ value: String(advisor.id), label: advisor.fullName })),
    majors: data.majors.map((major) => ({ value: String(major.id), label: majorCode(major.name) })),
    // The server's list has the advising statuses only; a student with no schedule
    // is 'No Schedule Yet' in the rows, so the filter offers that too.
    scheduleStatuses: [...new Set([statusLabel(NORMAL_STATUS.NO_SCHEDULE_YET), ...data.scheduleStatuses])].map((status) => ({ value: status, label: status })),
    pendingRequestTypes: data.pendingRequestTypes,
  }
}

// GET /users
// Every user account, staff and students, active or not (req 10).
// Administrators only.
// Server:   [{ id, fullName, email, role (lower case), studentId | null, accountStatus }]
// Returns:  [{ id, fullName, email, role (ROLES), studentId, accountStatus (ACCOUNT_STATUS) }], by full name
// Errors:   403 not an administrator
export async function getUsers() {
  const { data } = await apiClient.get('/users')
  return data.map((user) => ({ ...user, id: String(user.id), role: toRole(user.role) }))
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

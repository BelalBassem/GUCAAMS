import { majorCode } from '../utils/formatters.js'
import apiClient from './apiClient.js'
import { toStatus } from './authService.js'

// Contract status for every function in this file: agreed with Karam (read
// from server/controllers/userController.js). Every function calls the server.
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

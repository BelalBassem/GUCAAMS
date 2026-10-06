import { ROLES, STUDENT_TYPES } from '../utils/roles.js'
import apiClient from './apiClient.js'

// Contract status for every function in this file: agreed with Karam (read
// from server/controllers/authController.js and userController.js).

// The server names roles in lower case ('normal_student'); the app's ROLES are upper case.
const toRole = (role) => ROLES[String(role).toUpperCase()] ?? role

// The user as the app holds it. Login answers with the first four fields only;
// GET /users/me adds the student fields.
function toUser(user) {
  const role = toRole(user.role)
  const next = { id: user.id, fullName: user.fullName, email: user.email, role }
  if (user.studentId === undefined) return next
  return {
    ...next,
    studentId: user.studentId,
    studentType: role === ROLES.ADVISING_STUDENT ? STUDENT_TYPES.ADVISING : STUDENT_TYPES.NORMAL,
    major: user.major,
    majorId: user.majorId,
    semester: user.currentSemester,
    academicStanding: user.academicStanding,
    scheduleStatus: user.scheduleStatus,
    advisor: user.assignedAdvisor ?? null,
  }
}

// POST /auth/login
// Request:  { email, password }
// Response: { token, user: { id, fullName, email, role } }
// Errors:   400 not a GUC email; 401 wrong email or password; 403 account deactivated
export async function login({ email, password }) {
  const { data } = await apiClient.post('/auth/login', { email, password })
  return { token: data.token, user: toUser(data.user) }
}

// GET /users/me
// Response: { id, fullName, email, role } plus, for students,
//   { studentId, studentType, major (name), majorId, currentSemester, academicStanding,
//     scheduleStatus, assignedAdvisor: { fullName, email } | null (advising students only) }
// Returns { user } in the app's shape.
export async function getCurrentUser() {
  const { data } = await apiClient.get('/users/me')
  return { user: toUser(data) }
}

// POST /auth/logout
// Signs the account out on every device.
// Response: { message }
export async function logout() {
  await apiClient.post('/auth/logout')
  return null
}

// POST /auth/forgot-password
// Request:  { email }
// Response: { message }, the same whether or not the account exists. A 6-digit
//           code is emailed; it lasts 10 minutes and can be re-sent after 60 seconds.
export async function requestPasswordReset({ email }) {
  await apiClient.post('/auth/forgot-password', { email })
  return null
}

// POST /auth/reset-password
// Request:  { email, otp (6 digits), newPassword (8 characters or more) }
// Response: { message }
// Errors:   400 wrong or expired code. The code is checked here, together with
//           the new password; there is no separate "verify code" request.
export async function resetPassword({ email, otp, newPassword }) {
  await apiClient.post('/auth/reset-password', { email, otp, newPassword })
  return null
}

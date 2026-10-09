import { ROLES, STUDENT_TYPES } from '../utils/roles.js'
import { ADVISING_STATUS, STATUS_META } from '../utils/statuses.js'
import apiClient from './apiClient.js'

// Why the app signed the user out by itself ('deactivated'), for the sign-in page.
export { clearSignedOutNotice, readSignedOutNotice } from './apiClient.js'

// Contract status for every function in this file: agreed with Karam (read
// from server/controllers/authController.js and userController.js).

// The server names roles in lower case ('normal_student'); the app's ROLES are upper case.
export const toRole = (role) => ROLES[String(role).toUpperCase()] ?? role

// The server sends academic-standing labels ('Good Standing', 'Probation')
// and schedule-status text ('Swap Request Open'); the app's statuses are constants
// ('GOOD_STANDING'). Text that names no known status is kept as written, and
// StatusBadge shows it as it is.
export function toStatus(text) {
  if (!text) return null
  const key = String(text).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_')
  return key in STATUS_META ? key : text
}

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
    academicStanding: toStatus(user.academicStanding),
    scheduleStatus: role === ROLES.ADVISING_STUDENT ? ADVISING_STATUS.NOT_STARTED : toStatus(user.workflowStatus),
    blockingStep: user.blockingStep ?? null,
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
//   { studentId, studentType, major (name), majorId, currentSemester, academicStanding
//     ('Good Standing' | 'Probation'), workflowStatus (calculated as in the student list: 'NO_SCHEDULE_YET' or
//     'SCHEDULE_ASSIGNED'), blockingStep, assignedAdvisor: { fullName, email } | null (advising students only) }
// Returns { user } in the app's shape; advising students show NOT_STARTED,
// and normal students use the server's workflow status as their scheduleStatus.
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

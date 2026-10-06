// The five application roles. Never type a role string inline; import from here.
export const ROLES = {
  NORMAL_STUDENT: 'NORMAL_STUDENT',
  ADVISING_STUDENT: 'ADVISING_STUDENT',
  ADVISOR: 'ADVISOR',
  COORDINATOR: 'COORDINATOR',
  ADMINISTRATOR: 'ADMINISTRATOR',
}

export const ROLE_LABELS = {
  [ROLES.NORMAL_STUDENT]: 'Normal student',
  [ROLES.ADVISING_STUDENT]: 'Advising student',
  [ROLES.ADVISOR]: 'Advisor',
  [ROLES.COORDINATOR]: 'Coordinator',
  [ROLES.ADMINISTRATOR]: 'Administrator',
}

export const STUDENT_ROLES = [ROLES.NORMAL_STUDENT, ROLES.ADVISING_STUDENT]
export const STAFF_ROLES = [ROLES.ADVISOR, ROLES.COORDINATOR, ROLES.ADMINISTRATOR]
export const ALL_ROLES = [...STUDENT_ROLES, ...STAFF_ROLES]

// Where each role lands after signing in, and where it is sent when it opens
// a route it may not access.
export const LANDING_PATHS = {
  [ROLES.NORMAL_STUDENT]: '/schedule',
  [ROLES.ADVISING_STUDENT]: '/schedule',
  [ROLES.ADVISOR]: '/advising-students',
  [ROLES.COORDINATOR]: '/students',
  [ROLES.ADMINISTRATOR]: '/students',
}

export const STUDENT_TYPES = {
  NORMAL: 'NORMAL',
  ADVISING: 'ADVISING',
}

export const STUDENT_TYPE_LABELS = {
  [STUDENT_TYPES.NORMAL]: 'Normal',
  [STUDENT_TYPES.ADVISING]: 'Advising',
}

export function isStudent(role) {
  return STUDENT_ROLES.includes(role)
}

export function isStaff(role) {
  return STAFF_ROLES.includes(role)
}

export function landingPathFor(role) {
  return LANDING_PATHS[role] ?? '/login'
}

const STAFF_EMAIL = /^[^\s@]+@guc\.edu\.eg$/i
const STUDENT_EMAIL = /^[^\s@]+@student\.guc\.edu\.eg$/i

export function isStaffEmail(email) {
  return STAFF_EMAIL.test(email.trim())
}

export function isStudentEmail(email) {
  return STUDENT_EMAIL.test(email.trim())
}

export function isGucEmail(email) {
  return isStaffEmail(email) || isStudentEmail(email)
}

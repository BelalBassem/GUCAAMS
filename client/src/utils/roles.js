// The six application roles. Never type a role string inline; import from here.
// STAFF is a staff account outside the advising system: a Coordinator adding it
// makes it an ADVISOR, and removing or deactivating it makes it STAFF again.
export const ROLES = {
  NORMAL_STUDENT: 'NORMAL_STUDENT',
  ADVISING_STUDENT: 'ADVISING_STUDENT',
  STAFF: 'STAFF',
  ADVISOR: 'ADVISOR',
  COORDINATOR: 'COORDINATOR',
  ADMINISTRATOR: 'ADMINISTRATOR',
}

export const ROLE_LABELS = {
  [ROLES.NORMAL_STUDENT]: 'Normal student',
  [ROLES.ADVISING_STUDENT]: 'Advising student',
  [ROLES.STAFF]: 'Staff',
  [ROLES.ADVISOR]: 'Advisor',
  [ROLES.COORDINATOR]: 'Coordinator',
  [ROLES.ADMINISTRATOR]: 'Administrator',
}

export const STUDENT_ROLES = [ROLES.NORMAL_STUDENT, ROLES.ADVISING_STUDENT]
// The roles that work on students. STAFF is left out on purpose: it gets the
// account pages only.
export const STAFF_ROLES = [ROLES.ADVISOR, ROLES.COORDINATOR, ROLES.ADMINISTRATOR]
export const ALL_ROLES = [...STUDENT_ROLES, ROLES.STAFF, ...STAFF_ROLES]

// Where each role lands after signing in, and where it is sent when it opens
// a route it may not access.
export const LANDING_PATHS = {
  [ROLES.NORMAL_STUDENT]: '/schedule',
  [ROLES.ADVISING_STUDENT]: '/schedule',
  [ROLES.STAFF]: '/profile',
  [ROLES.ADVISOR]: '/advising-students',
  [ROLES.COORDINATOR]: '/dashboard',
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

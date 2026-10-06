import { ROLES, STUDENT_TYPES } from '../utils/roles.js'

// Tabs of the student detail hub (/students/:studentId/:tab).
// The hub page is Alaa's; each tab is a component in its owner's folder.
// A tab shows only when the viewer's role and the student's type both match.
// Sprint 2 adds tabs here, not new pages.

const { ADVISOR, COORDINATOR, ADMINISTRATOR } = ROLES
const { NORMAL, ADVISING } = STUDENT_TYPES
const STAFF = [ADVISOR, COORDINATOR, ADMINISTRATOR]
const ADVISING_STAFF = [ADVISOR, COORDINATOR]

export const STUDENT_TABS = [
  { key: 'overview', label: 'Overview', roles: STAFF, studentTypes: [NORMAL, ADVISING], load: () => import('../pages/students/StudentOverviewTab.jsx'), owner: 'Alaa', reqs: '9, 53, 14, 10' },
  { key: 'schedule', label: 'Schedule', roles: STAFF, studentTypes: [NORMAL, ADVISING], load: () => import('../pages/schedule/StudentScheduleTab.jsx'), owner: 'Omar', reqs: '31' },
  { key: 'academic-history', label: 'Academic History', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/academics/AcademicHistoryPage.jsx'), owner: 'Alaa', reqs: '54' },
  { key: 'transcript', label: 'Transcript', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/academics/TranscriptPage.jsx'), owner: 'Alaa', reqs: '55, 56' },
  { key: 'preferences', label: 'Preferences', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/preferences/StudentPreferencesTab.jsx'), owner: 'Omar', reqs: '58' },
  { key: 'mandatory-courses', label: 'Mandatory Courses', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/students/MandatoryCoursesTab.jsx'), owner: 'Alaa', reqs: '61' },
]

export const DEFAULT_STUDENT_TAB = 'overview'

// Tabs the viewer may see for this student, ready for <Tabs>:
// [{ key, label, to }]
export function studentTabsFor(role, studentType, studentId) {
  return STUDENT_TABS.filter((tab) => tab.roles.includes(role) && tab.studentTypes.includes(studentType)).map((tab) => ({
    key: tab.key,
    label: tab.label,
    to: `/students/${studentId}/${tab.key}`,
  }))
}

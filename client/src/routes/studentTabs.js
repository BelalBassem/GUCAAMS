import { ROLES, STUDENT_TYPES } from '../utils/roles.js'

// Tabs of the student detail hub (/students/:studentId/:tab).
// The hub page is Alaa's; each tab is a component in its owner's folder.
// A tab shows only when the viewer's role and the student's type both match.
// Sprint 2 adds tabs here, not new pages.
//
// enabled: false keeps a tab out of the hub until its page merges (then Omar
// deletes the flag). The dev preview at
// /dev/student-tab/:tab/:studentId still shows it, so it can be built.

const { ADVISOR, COORDINATOR, ADMINISTRATOR } = ROLES
const { NORMAL, ADVISING } = STUDENT_TYPES
const STAFF = [ADVISOR, COORDINATOR, ADMINISTRATOR]
const ADVISING_STAFF = [ADVISOR, COORDINATOR]
const RECORDS_STAFF = [COORDINATOR, ADMINISTRATOR]

export const STUDENT_TABS = [
  { key: 'overview', label: 'Overview', roles: STAFF, studentTypes: [NORMAL, ADVISING], load: () => import('../pages/students/StudentOverviewTab.jsx'), owner: 'Alaa', reqs: '9, 53, 14, 10' },
  { key: 'schedule', label: 'Schedule', roles: STAFF, studentTypes: [NORMAL, ADVISING], load: () => import('../pages/schedule/StudentScheduleTab.jsx'), owner: 'Omar', reqs: '31' },
  { key: 'academic-history', label: 'Academic History', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/academics/AcademicHistoryPage.jsx'), owner: 'Alaa', reqs: '54' },
  { key: 'transcript', label: 'Transcript', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/academics/TranscriptPage.jsx'), owner: 'Alaa', reqs: '55, 56' },
  { key: 'preferences', label: 'Preferences', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/preferences/StudentPreferencesTab.jsx'), owner: 'Omar', reqs: '58' },
  { key: 'mandatory-courses', label: 'Mandatory Courses', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/students/MandatoryCoursesTab.jsx'), owner: 'Alaa', reqs: '61, 64' },
  // Sprint 2
  { key: 'builder', label: 'Schedule Builder', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/builder/ScheduleBuilderTab.jsx'), owner: 'Omar', reqs: '62, 63, 70-80' },
  { key: 'extra-hours', label: 'Extra Hours', roles: ADVISING_STAFF, studentTypes: [ADVISING], load: () => import('../pages/extraHours/ExtraHoursTab.jsx'), owner: 'Loay', reqs: '83' },
  { key: 'graduation-plan', label: 'Graduation Plan', roles: [ADVISOR], studentTypes: [ADVISING], load: () => import('../pages/graduation/GraduationPlanTab.jsx'), owner: 'Alaa', reqs: '103-108' },
  // Sprint 3 extra feature (Omar): AI Advisor Assistant
  { key: 'assistant', label: 'AI Assistant', roles: [ADVISOR], studentTypes: [ADVISING], load: () => import('../pages/assistant/AdvisorAssistantTab.jsx'), owner: 'Omar', reqs: 'Sprint 3 extra' },
  { key: 'activity', label: 'Activity', roles: RECORDS_STAFF, studentTypes: [ADVISING], load: () => import('../pages/activity/StudentActivityTab.jsx'), owner: 'Alaa', reqs: '123' },
]

export const DEFAULT_STUDENT_TAB = 'overview'

// Tabs the viewer may see for this student, ready for <Tabs>:
// [{ key, label, to }]
export function studentTabsFor(role, studentType, studentId) {
  return STUDENT_TABS.filter((tab) => tab.enabled !== false && tab.roles.includes(role) && tab.studentTypes.includes(studentType)).map((tab) => ({
    key: tab.key,
    label: tab.label,
    to: `/students/${studentId}/${tab.key}`,
  }))
}

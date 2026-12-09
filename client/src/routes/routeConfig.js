import { matchPath } from 'react-router-dom'
import { ALL_ROLES, ROLES, STAFF_ROLES, STUDENT_ROLES } from '../utils/roles.js'

// Single source of truth for every signed-in route: path, page, who may open
// it, and how it appears in the sidebar. The router, the route guards and the
// sidebar are all generated from this list.
//
// To add a page: add an entry here. Never hardcode a link to a page elsewhere.
//
// Fields
//   path      route path
//   load      () => import('...') of the page file (default export = the page)
//   roles     roles allowed to open it
//   label     sidebar label and browser tab title
//   group     sidebar group; omit to keep the page out of the sidebar
//   icon      icon name for the sidebar
//   enabled   false keeps a route out of the router and the sidebar (Sprint 2)
//   signpost  true: the page is the campus signpost, drawn without the sidebar
//             (its signs move into the sidebar when one is chosen)
//   owner     who builds the page; reqs: requirement IDs it covers
//
// The order of entries is the order in the sidebar.
//
// Sprint 2 entries sit where they will appear in the sidebar, with
// `enabled: false`. Omar deletes the flag once the page has merged, never
// earlier. Page owners may drop it locally to open their page, uncommitted.

const { NORMAL_STUDENT, ADVISING_STUDENT, STAFF, ADVISOR, COORDINATOR, ADMINISTRATOR } = ROLES

// Lost & Found Hub (Sprint 3): students, Staff (a building's Lost & Found worker
// keeps the plain staff role) and Coordinators (read-only). What each one sees
// inside comes from GET /lost-found/me, not from these roles; Advisors and
// Administrators never have Lost & Found access on the server.
const LOST_FOUND_ROLES = [...STUDENT_ROLES, STAFF, COORDINATOR]

// The campus signpost: every page of the user's sidebar as a sign. Signing in
// through the campus gate lands here (not in Simple view), and the sidebar's
// brand leads back to it.
export const SIGNPOST_PATH = '/campus'
export const CAMPUS_DIRECTIONS_PATH = '/campus/directions'

export const ROUTES = [
  // ---- Coordinator overview (Sprint 2). The Coordinator landing page (utils/roles.js).
  { path: '/dashboard', load: () => import('../pages/dashboard/PendingWorkPage.jsx'), roles: [COORDINATOR], label: 'Pending Work', group: 'Overview', icon: 'grid', owner: 'Loay', reqs: '122' },

  // ---- Students
  { path: '/schedule', load: () => import('../pages/schedule/MySchedulePage.jsx'), roles: STUDENT_ROLES, label: 'My Schedule', group: 'Schedule', icon: 'calendar', owner: 'Omar', reqs: '31, 49' },
  { path: '/electives', load: () => import('../pages/schedule/ElectiveDeclarationPage.jsx'), roles: [NORMAL_STUDENT, ADVISING_STUDENT], navigationRoles: [NORMAL_STUDENT], minSemester: 9, label: 'Elective Declaration', group: 'Schedule', icon: 'book' },
  { path: '/elective-schedules/:scheduleId', load: () => import('../pages/templates/ElectiveScheduleEditorPage.jsx'), roles: [COORDINATOR], label: 'Elective Schedule' },
  { path: '/courses', load: () => import('../pages/schedule/MyCoursesPage.jsx'), roles: STUDENT_ROLES, label: 'My Courses', group: 'Schedule', icon: 'book', owner: 'Omar', reqs: '32, 33' },
  { path: '/swap', load: () => import('../pages/schedule/ScheduleSwapPage.jsx'), roles: [NORMAL_STUDENT], label: 'Schedule Swap', group: 'Schedule', icon: 'swap', owner: 'Omar', reqs: '34' },
  { path: '/preferences', load: () => import('../pages/preferences/PreferencesPage.jsx'), roles: [ADVISING_STUDENT], label: 'Preferences', group: 'Schedule', icon: 'sliders', owner: 'Omar', reqs: '57' },
  { path: '/academic-history', load: () => import('../pages/academics/AcademicHistoryPage.jsx'), roles: [ADVISING_STUDENT], label: 'Academic History', group: 'Academics', icon: 'cap', owner: 'Alaa', reqs: '54' },
  { path: '/transcript', load: () => import('../pages/academics/TranscriptPage.jsx'), roles: [ADVISING_STUDENT], label: 'Transcript', group: 'Academics', icon: 'file-text', owner: 'Alaa', reqs: '55, 56' },
  { path: '/wallet', load: () => import('../pages/wallet/WalletPage.jsx'), roles: [ADVISING_STUDENT], label: 'Wallet', group: 'Academics', icon: 'wallet', owner: 'Loay', reqs: '89' },
  // Sprint 2
  { path: '/requests', load: () => import('../pages/requests/MyRequestsPage.jsx'), roles: [ADVISING_STUDENT], label: 'Slot-change Requests', group: 'Advising', icon: 'inbox', owner: 'Loay', reqs: '40, 41, 42' },
  { path: '/extra-hours', load: () => import('../pages/extraHours/ExtraHoursPaymentPage.jsx'), roles: [ADVISING_STUDENT], label: 'Extra-hours Payment', group: 'Advising', icon: 'card', owner: 'Loay', reqs: '88, 90, 91, 92, 93, 97' },
  { path: '/extra-hours/receipts/:receiptId', load: () => import('../pages/extraHours/ReceiptPage.jsx'), roles: [ADVISING_STUDENT], label: 'Receipt', owner: 'Loay', reqs: '94' },
  { path: '/graduation-plan', load: () => import('../pages/graduation/MyGraduationPlanPage.jsx'), roles: [ADVISING_STUDENT], label: 'Graduation Plan', group: 'Advising', icon: 'flag', owner: 'Alaa', reqs: '114, 115' },
  // Google sends the student back here after the consent screen.
  { path: '/calendar/callback', load: () => import('../pages/schedule/CalendarCallbackPage.jsx'), roles: STUDENT_ROLES, label: 'Connecting your calendar', owner: 'Omar', reqs: '116' },

  // ---- Staff: students
  { path: '/advising-students', load: () => import('../pages/students/AdvisingStudentsPage.jsx'), roles: [ADVISOR], label: 'Advising Students', group: 'Students', icon: 'user-check', owner: 'Alaa', reqs: '50, 51, 52, 53' },
  { path: '/students', load: () => import('../pages/students/StudentsPage.jsx'), roles: [COORDINATOR, ADMINISTRATOR], label: 'Students', group: 'Students', icon: 'users', owner: 'Alaa', reqs: '6, 7, 8, 9' },
  { path: '/students/:studentId/:tab?', load: () => import('../pages/students/StudentDetailPage.jsx'), roles: STAFF_ROLES, label: 'Student', owner: 'Alaa', reqs: '9, 53' },
  { path: '/users', load: () => import('../pages/account/UserAccountsPage.jsx'), roles: [ADMINISTRATOR], label: 'User Accounts', group: 'Students', icon: 'user', owner: 'Loay', reqs: '10' },

  // ---- Coordinator: setup
  { path: '/advisors', load: () => import('../pages/advisors/AdvisorsPage.jsx'), roles: [COORDINATOR], label: 'Advisors', group: 'Setup', icon: 'user', owner: 'Alaa', reqs: '11, 12' },
  { path: '/schedule-templates', load: () => import('../pages/templates/ScheduleTemplatesPage.jsx'), roles: [COORDINATOR], label: 'Schedule Templates', group: 'Setup', icon: 'calendar', owner: 'Omar', reqs: '28, 29, 30' },
  // :kind is 'lectures' or 'tutorials' (TEMPLATE_KINDS in utils/templates.js).
  { path: '/schedule-templates/:kind/:templateId', load: () => import('../pages/templates/ScheduleTemplateEditorPage.jsx'), roles: [COORDINATOR], label: 'Schedule', owner: 'Omar', reqs: '28, 29' },

  // ---- Staff: request queues (Sprint 2). Each list opens its detail page.
  { path: '/slot-change-requests', load: () => import('../pages/requests/SlotChangeRequestsPage.jsx'), roles: [ADVISOR, COORDINATOR], label: 'Slot-change Requests', group: 'Requests', icon: 'inbox', owner: 'Alaa', reqs: '43, 44, 45, 46' },
  { path: '/slot-change-requests/:requestId', load: () => import('../pages/requests/SlotChangeReviewPage.jsx'), roles: [ADVISOR, COORDINATOR], label: 'Slot-change request', owner: 'Omar', reqs: '46, 47' },
  { path: '/graduation-plans', load: () => import('../pages/graduation/GraduationPlansPage.jsx'), roles: [ADVISOR, COORDINATOR], label: 'Graduation Plans', group: 'Requests', icon: 'flag', owner: 'Alaa', reqs: '109, 110, 111, 112, 113' },
  { path: '/graduation-plans/:planId', load: () => import('../pages/graduation/GraduationPlanDetailPage.jsx'), roles: [ADVISOR, COORDINATOR], label: 'Graduation plan', owner: 'Alaa', reqs: '109, 110, 111, 112, 113' },
  { path: '/mandatory-removal-requests', load: () => import('../pages/requests/RemovalRequestsPage.jsx'), roles: [COORDINATOR], label: 'Term Exemptions', group: 'Requests', icon: 'clipboard', owner: 'Alaa', reqs: '65, 66, 67, 68, 69' },
  { path: '/mandatory-removal-requests/:requestId', load: () => import('../pages/requests/RemovalRequestDetailPage.jsx'), roles: [COORDINATOR], label: 'Term exemption request', owner: 'Alaa', reqs: '65, 66, 67, 68, 69' },
  { path: '/extra-hours-requests', load: () => import('../pages/extraHours/ExtraHoursRequestsPage.jsx'), roles: [COORDINATOR], label: 'Extra-hours Requests', group: 'Requests', icon: 'clock', owner: 'Loay', reqs: '84, 85, 86, 87' },
  { path: '/extra-hours-requests/:requestId', load: () => import('../pages/extraHours/ExtraHoursRequestDetailPage.jsx'), roles: [COORDINATOR], label: 'Extra-hours request', owner: 'Loay', reqs: '84, 85, 86, 87' },

  // ---- Administrator: academics
  { path: '/terms', load: () => import('../pages/terms/TermsPage.jsx'), roles: [ADMINISTRATOR], label: 'Academic Terms', group: 'Academics', icon: 'calendar', owner: 'Loay', reqs: '16, 17' },
  { path: '/catalogue', load: () => import('../pages/catalogue/CataloguePage.jsx'), roles: [ADMINISTRATOR], label: 'Course Catalogue', group: 'Academics', icon: 'book', owner: 'Loay', reqs: '18, 19, 20, 21' },
  { path: '/catalogue/new', load: () => import('../pages/catalogue/CourseFormPage.jsx'), roles: [ADMINISTRATOR], label: 'Add course', owner: 'Loay', reqs: '18, 19, 20' },
  { path: '/catalogue/import', load: () => import('../pages/catalogue/CatalogueImportPage.jsx'), roles: [ADMINISTRATOR], label: 'Import courses', owner: 'Loay', reqs: '128' },
  { path: '/catalogue/:courseId', load: () => import('../pages/catalogue/CourseFormPage.jsx'), roles: [ADMINISTRATOR], label: 'Edit course', owner: 'Loay', reqs: '18, 19, 20, 21' },
  { path: '/offerings', load: () => import('../pages/offerings/OfferingsPage.jsx'), roles: [ADMINISTRATOR], label: 'Course Offerings', group: 'Academics', icon: 'layers', owner: 'Omar', reqs: '22, 24, 27' },
  { path: '/offerings/new', load: () => import('../pages/offerings/OfferingFormPage.jsx'), roles: [ADMINISTRATOR], label: 'Add offering', owner: 'Omar', reqs: '22' },
  { path: '/offerings/:offeringId', load: () => import('../pages/offerings/OfferingDetailPage.jsx'), roles: [ADMINISTRATOR], label: 'Offering', owner: 'Omar', reqs: '23, 25, 26' },

  // ---- Coordinator and Administrator: records (Sprint 2)
  { path: '/financial-records', load: () => import('../pages/finance/FinancialRecordsPage.jsx'), roles: [COORDINATOR, ADMINISTRATOR], label: 'Financial Records', group: 'Records', icon: 'receipt', owner: 'Loay', reqs: '98, 99, 100, 101, 102, 127' },
  { path: '/financial-records/:recordId', load: () => import('../pages/finance/FinancialRecordDetailPage.jsx'), roles: [COORDINATOR, ADMINISTRATOR], label: 'Financial record', owner: 'Loay', reqs: '98, 99, 100, 101, 102' },
  { path: '/activity-history', load: () => import('../pages/activity/ActivityHistoryPage.jsx'), roles: [COORDINATOR, ADMINISTRATOR], label: 'Activity History', group: 'Records', icon: 'history', owner: 'Alaa', reqs: '123, 124, 125, 126' },

  // ---- GUC Room Finder (Sprint 3), every role
  { path: '/rooms', load: () => import('../pages/rooms/RoomFinderPage.jsx'), roles: ALL_ROLES, label: 'Room Finder', group: 'Campus', icon: 'search', owner: 'Alaa', reqs: 'Sprint 3: GUC Room Finder' },
  { path: '/room-bookings', load: () => import('../pages/rooms/MyRoomBookingsPage.jsx'), roles: [NORMAL_STUDENT, ADVISING_STUDENT, ROLES.STAFF, ADVISOR, COORDINATOR], label: 'My Room Bookings', group: 'Campus', icon: 'calendar', owner: 'Alaa', reqs: 'Sprint 3: GUC Room Finder' },
  { path: '/rooms/:roomId', load: () => import('../pages/rooms/RoomDetailPage.jsx'), roles: ALL_ROLES, label: 'Room', owner: 'Alaa', reqs: 'Sprint 3: GUC Room Finder' },

  // ---- Project Team Finder (Sprint 3), students only
  { path: '/teams', load: () => import('../pages/teams/TeamFinderPage.jsx'), roles: STUDENT_ROLES, label: 'Team Finder', group: 'Campus', icon: 'users', reqs: 'Sprint 3: Project Team Finder' },
  { path: '/teams/:courseId', load: () => import('../pages/teams/CourseTeamBoardPage.jsx'), roles: STUDENT_ROLES, label: 'Course Team Board', reqs: 'Sprint 3: Project Team Finder' },

  // ---- Campus wayfinding
  { path: CAMPUS_DIRECTIONS_PATH, load: () => import('../pages/campus/CampusDirectionsPage.jsx'), roles: [...STUDENT_ROLES, STAFF, ADVISOR, COORDINATOR], label: 'Campus Directions', group: 'Campus', icon: 'flag' },
  // ---- Lost & Found Hub (Sprint 3). /lost-found opens the user's first tab.
  { path: '/lost-found', load: () => import('../pages/lostFound/LostFoundHubPage.jsx'), roles: LOST_FOUND_ROLES, label: 'Lost & Found', group: 'Services', icon: 'inbox', owner: 'Mariam', reqs: 'Sprint 3: Lost & Found Hub' },
  { path: '/lost-found/:tab', load: () => import('../pages/lostFound/LostFoundHubPage.jsx'), roles: LOST_FOUND_ROLES, label: 'Lost & Found', owner: 'Mariam', reqs: 'Sprint 3: Lost & Found Hub' },
  { path: '/lost-found/items/:itemId', load: () => import('../pages/lostFound/LostFoundItemPage.jsx'), roles: LOST_FOUND_ROLES, label: 'Lost item', owner: 'Mariam', reqs: 'Sprint 3: Lost & Found Hub' },

  // ---- Everyone (reached from the top bar, not the sidebar)
  { path: SIGNPOST_PATH, load: () => import('../pages/campus/CampusSignpostPage.jsx'), roles: ALL_ROLES, label: 'Campus', signpost: true, owner: 'Omar' },
  { path: '/profile', load: () => import('../pages/account/ProfilePage.jsx'), roles: ALL_ROLES, label: 'Profile', owner: 'Loay', reqs: '4, 15' },
  { path: '/notifications', load: () => import('../pages/account/NotificationsPage.jsx'), roles: ALL_ROLES, label: 'Notifications', owner: 'Loay', reqs: '5, 117, 119, 120, 121' },
]

export const PUBLIC_ROUTES = [
  { path: '/login', load: () => import('../pages/auth/LoginPage.jsx'), label: 'Sign in', owner: 'Loay', reqs: '1' },
  { path: '/forgot-password', load: () => import('../pages/auth/ResetPasswordPage.jsx'), label: 'Reset password', owner: 'Loay', reqs: '2' },
]

export const enabledRoutes = () => ROUTES.filter((route) => route.enabled !== false && route.load)

// The in-app address to open for a link the server sent (a notification's link,
// 117-121), or null when no enabled page for this role matches it, so a link to a
// page that has not merged yet is never shown as a dead link.
export function appLinkFor(link, role) {
  if (typeof link !== 'string' || !link.startsWith('/')) return null
  const pathname = link.split(/[?#]/)[0]
  const open = enabledRoutes().some((route) => (!route.roles || route.roles.includes(role)) && matchPath({ path: route.path, end: true }, pathname))
  return open ? link : null
}

// Sidebar for a role: [{ label, items: [{ path, label, icon }] }], in config order.
export function sidebarFor(role, user) {
  const groups = []
  for (const route of enabledRoutes()) {
    if (!route.group || !(route.navigationRoles ?? route.roles).includes(role) || (route.minSemester && Number(user?.semester ?? 0) < route.minSemester)) continue
    let group = groups.find((g) => g.label === route.group)
    if (!group) {
      group = { label: route.group, items: [] }
      groups.push(group)
    }
    group.items.push({ path: route.path, label: route.label, icon: route.icon })
  }
  return groups
}

import apiClient from './apiClient.js'
import { toStatus } from './authService.js'
import { SESSION_TYPE_LABELS } from '../utils/timetable.js'
import { plural } from '../utils/formatters.js'

// The Coordinator's pending-work dashboard, /dashboard (Loay, 122).
//
// Contract status: agreed with Belal, read from server/controllers/pendingWorkService.js
// (GET /api/dashboard/pending-work, Coordinators only, no query parameters). Always
// calls the server. Every status is system-derived and read-only; the page groups
// by student type, request type and Advisor in the browser.
//
//   student row (every student, sorted by name):
//     { id, fullName, studentId, studentType ('ADVISING' | 'NORMAL', STUDENT_TYPES),
//       accountStatus ('ACTIVE' | 'INACTIVE'), advisor: { id, fullName, email } | null,
//       workflowStatuses: [STATUS_META key]   a stage (NOT_STARTED, DRAFT, PROCESSED,
//                         SCHEDULE_ASSIGNED, ...) plus any conditions (CHANGE_REQUEST_PENDING,
//                         AWAITING_PAYMENT_CHOICE, SWAP_REQUEST_OPEN, ...), stage first
//       blockingSteps: [STATUS_META key]      CHANGE_REQUEST_PENDING, PENDING_APPROVAL,
//                                             AWAITING_PAYMENT_CHOICE, SCHEDULE_INVALID; [] when nothing blocks
//       currentTermAssignment: { groupNumber, tutorialNumber } | null   normal students
//       updatedAt }
//   item (one request awaiting action, oldest first):
//     { id, type (PENDING_REQUEST_TYPES value), status, settlementStatus | null,
//       actionBy (PENDING_ACTION_BY key), summary ('CSEN 501 tutorial'),
//       student: { id, fullName, studentId, studentType, accountStatus },
//       advisor: { id, fullName, email } | null, academicTerm: { id, name } | null,
//       course: { id, code, name } | null, componentType, totalHours, planId,
//       submittedAt, link }   link: where it is handled; pass it through appLinkFor
//   unlinked item: an item whose student account is missing or not a student, with
//     student null, studentAccountId and unlinkedReason (STUDENT_NOT_FOUND |
//     NOT_A_STUDENT_ACCOUNT). Shown separately; it has no student to group by.

// What the item is about, in a few words.
function summaryOf(item) {
  const course = item.course?.code ?? null
  switch (item.type) {
    case 'SLOT_CHANGE':
      return [course, SESSION_TYPE_LABELS[item.componentType]?.toLowerCase()].filter(Boolean).join(' ') || 'Slot change'
    case 'MANDATORY_REMOVAL':
    case 'EXIT_EXAM':
      return course ?? ''
    case 'EXTRA_HOURS':
    case 'EXTRA_HOURS_PAYMENT':
      return item.totalHours == null ? '' : plural(item.totalHours, 'extra hour')
    case 'GRADUATION_PLAN':
      return 'Submitted plan'
    case 'SWAP_REQUEST':
      return 'Open whole-schedule swap'
    default:
      return ''
  }
}

// The page where the item is decided or followed up.
function linkOf(item) {
  const studentId = item.student?.id
  switch (item.type) {
    case 'SLOT_CHANGE':
      return `/slot-change-requests/${item.id}`
    case 'MANDATORY_REMOVAL':
      return `/mandatory-removal-requests/${item.id}`
    case 'EXTRA_HOURS':
      return `/extra-hours-requests/${item.id}`
    case 'EXTRA_HOURS_PAYMENT':
      return studentId ? `/students/${studentId}/extra-hours` : null
    case 'EXIT_EXAM':
      return item.planId ? `/graduation-plans/${item.planId}` : '/graduation-plans'
    case 'GRADUATION_PLAN':
      return item.planId ? `/graduation-plans/${item.planId}` : '/graduation-plans'
    case 'SWAP_REQUEST':
      return studentId ? `/students/${studentId}` : null
    default:
      return null
  }
}

const toItem = (item) => {
  const next = {
    ...item,
    id: String(item.id),
    status: toStatus(item.status),
    settlementStatus: toStatus(item.settlementStatus),
    student: item.student ? { ...item.student, id: String(item.student.id) } : null,
  }
  return { ...next, summary: summaryOf(next), link: linkOf(next) }
}

const toStudentRow = (student) => ({
  ...student,
  id: String(student.id),
  workflowStatuses: (student.workflowStatuses ?? []).map(toStatus),
  blockingSteps: (student.blockingSteps ?? []).map(toStatus),
})

// GET /dashboard/pending-work
// Server:   { academicTerm: { id, name } | null, generatedAt, students, items, unlinkedItems }
// Returns:  the same, with items carrying summary and link
// Errors:   403 not a Coordinator
export async function getPendingWork() {
  const { data } = await apiClient.get('/dashboard/pending-work')
  return {
    academicTerm: data.academicTerm ?? null,
    generatedAt: data.generatedAt ?? null,
    students: (data.students ?? []).map(toStudentRow),
    items: (data.items ?? []).map(toItem),
    unlinkedItems: (data.unlinkedItems ?? []).map(toItem),
  }
}

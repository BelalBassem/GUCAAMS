import { scheduleStatusOf } from './advisingSchedules.js'
import { listRequests as listExtraHours } from './extraHours.js'
import { listPlans } from './graduationPlans.js'
import { MOCK_STUDENTS } from './mockServer.js'
import { listRequests as listRemovals } from './removalRequests.js'
import { listRequests as listSlotChanges } from './slotChanges.js'

// Fake pending-work dashboard (services/dashboardService.js, Belal).
// Built from the other fakes, so it changes as requests are decided.
// Rules (122): statuses are system-derived and read-only; every item links
// to the page where it is decided.

const BLOCKING_STEP = {
  NOT_STARTED: 'Advisor to start the schedule',
  DRAFT: 'Advisor to finish the draft',
  READY_FOR_STUDENT_REVIEW: 'Student to review the schedule',
  PROCESSED: null,
}

export function getPendingWork() {
  const items = [
    ...listSlotChanges().requests.filter((item) => item.status === 'PENDING').map((item) => ({ id: item._id, type: 'SLOT_CHANGE', student: item.student, advisor: item.advisor, summary: `${item.course.code} ${item.componentType.toLowerCase()}`, submittedAt: item.submittedAt, link: `/slot-change-requests/${item._id}` })),
    ...listRemovals().requests.filter((item) => item.status === 'PENDING').map((item) => ({ id: item._id, type: 'MANDATORY_REMOVAL', student: item.student, advisor: item.advisor, summary: item.course.code, submittedAt: item.submittedAt, link: `/mandatory-removal-requests/${item._id}` })),
    ...listExtraHours().requests.filter((item) => item.decision === 'PENDING').map((item) => ({ id: item._id, type: 'EXTRA_HOURS', student: item.student, advisor: item.advisor, summary: `${item.totalHours} extra hours`, submittedAt: item.submittedAt, link: `/extra-hours-requests/${item._id}` })),
    ...listPlans().plans.filter((item) => item.status === 'SUBMITTED').map((item) => ({ id: item._id, type: 'GRADUATION_PLAN', student: item.student, advisor: item.advisor, summary: 'Plan to accept or reject', submittedAt: item.submittedAt, link: `/graduation-plans/${item._id}` })),
    ...listPlans().plans.filter((item) => item.exitExam?.status === 'PENDING').map((item) => ({ id: `${item._id}-exam`, type: 'EXIT_EXAM', student: item.student, advisor: item.advisor, summary: `Exit exam for ${item.exitExam.course.code}`, submittedAt: item.exitExam.requestedAt, link: `/graduation-plans/${item._id}` })),
  ].map((item) => ({ ...item, student: { ...item.student, studentType: 'ADVISING' } }))

  const students = Object.values(MOCK_STUDENTS).map((student) => {
    const workflowStatus = scheduleStatusOf(student.id)
    return { id: student.id, fullName: student.fullName, studentId: student.studentId, studentType: 'ADVISING', advisor: student.advisor, workflowStatus, blockingStep: BLOCKING_STEP[workflowStatus] ?? null }
  })

  return { items, students }
}

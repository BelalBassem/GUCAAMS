import { GROUPS, courseById, groupById, withSeats } from './advisingCourses.js'
import { applySlotChange, assignedGroupOf, scheduleStatusOf, studentTimetable } from './advisingSchedules.js'
import { actor, ME_ADVISING, mockStudent, nextId, now, refuse, studentRef } from './mockServer.js'

// Fake slot-change requests (services/slotChangeService.js, Karam).
// Rules (40-48): a request only while the schedule is Ready for Student
// Review and before the advising deadline; one pending request per course
// component; only Pending can be withdrawn; approval picks the exact
// replacement, the server rechecks seats and clashes, and the schedule stays
// Ready for Student Review. The server shows an Advisor only their assigned
// students' requests; this fake shows everyone's.

const ADVISING_DEADLINE = '2026-11-19T23:59:00+02:00'
const LABEL = { LECTURE: 'lecture', TUTORIAL: 'tutorial', LAB: 'lab' }

const courseRef = (courseId) => {
  const { code, name } = courseById(courseId)
  return { id: courseId, code, name }
}

const request = (id, studentId, courseId, componentType, groupId, extra) => ({
  _id: id,
  status: 'PENDING',
  student: studentRef(studentId),
  advisor: mockStudent(studentId).advisor,
  course: courseRef(courseId),
  componentType,
  currentGroup: withSeats(groupById(courseId, componentType, groupId)),
  note: '',
  submittedAt: now(),
  response: null,
  ...extra,
})

const REQUESTS = [
  request('sc-201', 'u-advising', 'c-csen501', 'TUTORIAL', 'CSEN501-TUTORIAL-12', { note: 'I work on Saturday mornings. Thursday would be better.', submittedAt: '2026-10-14T08:40:00+03:00' }),
  request('sc-202', 'u-advising', 'c-dmet502', 'LAB', 'DMET502-LAB-12', {
    status: 'APPROVED', submittedAt: '2026-10-10T11:00:00+03:00',
    response: { note: 'Moved to P7 on Thursday.', decidedAt: '2026-10-11T09:30:00+03:00', decidedBy: { fullName: 'Dr. Mona Khalil', role: 'ADVISOR' }, replacementGroup: withSeats(groupById('c-dmet502', 'LAB', 'DMET502-LAB-7')) },
  }),
  request('sc-203', 'stu-farah', 'c-csen503', 'LAB', 'CSEN503-LAB-7', { note: 'The Wednesday lab clashes with my Arabic exam retake.', submittedAt: '2026-10-15T16:05:00+03:00' }),
  request('sc-204', 'stu-farah', 'c-math301', 'TUTORIAL', 'MATH301-TUTORIAL-12', {
    status: 'REJECTED', submittedAt: '2026-10-09T10:15:00+03:00',
    response: { note: 'T13 is the only other tutorial and it is full this week.', decidedAt: '2026-10-09T14:00:00+03:00', decidedBy: { fullName: 'Dr. Ahmed Fathy', role: 'ADVISOR' }, replacementGroup: null },
  }),
  request('sc-205', 'u-advising', 'c-huma501', 'TUTORIAL', 'HUMA501-TUTORIAL-1', { status: 'WITHDRAWN', submittedAt: '2026-10-12T19:20:00+03:00' }),
]

const find = (requestId) => REQUESTS.find((item) => item._id === requestId) ?? refuse(404, 'NOT_FOUND', 'This request does not exist.')

// Pending requests of a student, for the builder's Process check (81).
export const pendingSlotChanges = (studentId) => REQUESTS.filter((item) => item.student.id === studentId && item.status === 'PENDING')

// The other groups of the request's component, with seats and the student's
// sessions each one would clash with.
function alternativesOf(item) {
  const timetable = studentTimetable(item.student.id)
  const others = timetable.flatMap((course) => course.slots[0].meetings
    .filter((meeting) => !(course.courseId === item.course.id && meeting.type === item.componentType))
    .map((meeting) => ({ code: course.courseCode, type: meeting.type, day: meeting.day, slot: meeting.slot })))
  return (GROUPS[item.course.id]?.[item.componentType] ?? [])
    .filter((group) => group.groupId !== item.currentGroup.groupId)
    .map((group) => ({
      ...withSeats(group),
      clashes: group.meetings.flatMap((meeting) => others.filter((other) => other.day === meeting.day && other.slot === meeting.slot)),
    }))
}

// ---- Student (own requests)

export function getMyOptions() {
  const status = scheduleStatusOf(ME_ADVISING)
  const beforeDeadline = Date.now() < Date.parse(ADVISING_DEADLINE)
  const lockedReason = status !== 'READY_FOR_STUDENT_REVIEW'
    ? 'You can ask for a change only while your schedule is ready for your review.'
    : !beforeDeadline ? 'The advising deadline has passed.' : null
  return {
    canRequest: !lockedReason,
    lockedReason,
    advisingDeadline: ADVISING_DEADLINE,
    courses: studentTimetable(ME_ADVISING).map((course) => ({
      courseId: course.courseId,
      code: course.courseCode,
      name: course.courseName,
      components: Object.keys(GROUPS[course.courseId] ?? {}).map((type) => {
        const groupId = assignedGroupOf(ME_ADVISING, course.courseId, type)
        return { type, group: groupId ? withSeats(groupById(course.courseId, type, groupId)) : null }
      }),
    })),
  }
}

export function listMine() {
  return { requests: REQUESTS.filter((item) => item.student.id === ME_ADVISING) }
}

export function createRequest({ courseId, componentType, note }) {
  const options = getMyOptions()
  if (!options.canRequest) refuse(409, Date.now() < Date.parse(ADVISING_DEADLINE) ? 'NOT_IN_REVIEW' : 'ADVISING_DEADLINE_PASSED', options.lockedReason)
  const groupId = assignedGroupOf(ME_ADVISING, courseId, componentType) ?? refuse(400, 'NO_CURRENT_SLOT', 'Pick a course component that is in your schedule.', { fieldErrors: { componentType: 'Pick a component that is in your schedule.' } })
  if (REQUESTS.some((item) => item.student.id === ME_ADVISING && item.status === 'PENDING' && item.course.id === courseId && item.componentType === componentType)) {
    refuse(409, 'REQUEST_ALREADY_PENDING', `You already have a pending request for the ${courseById(courseId).code} ${LABEL[componentType]}.`)
  }
  const created = request(nextId('sc'), ME_ADVISING, courseId, componentType, groupId, { note: note ?? '' })
  REQUESTS.unshift(created)
  return { request: created }
}

export function withdrawRequest(requestId) {
  const item = find(requestId)
  if (item.status !== 'PENDING') refuse(409, 'NOT_PENDING', 'Only a pending request can be withdrawn.')
  item.status = 'WITHDRAWN'
  return { request: item }
}

// ---- Staff (Advisor, Coordinator)

// Oldest first, so the longest-waiting request is on top.
export function listRequests() {
  return { requests: [...REQUESTS].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt)) }
}

export function getRequest(requestId) {
  const item = find(requestId)
  return { request: item, alternatives: item.status === 'PENDING' ? alternativesOf(item) : [], studentSessions: studentTimetable(item.student.id) }
}

export function approveRequest(requestId, { replacementGroupId, note }) {
  const item = find(requestId)
  if (item.status !== 'PENDING') refuse(409, 'NOT_PENDING', 'This request was already decided or withdrawn.')
  const alternative = alternativesOf(item).find((group) => group.groupId === replacementGroupId) ?? refuse(400, 'INVALID_REPLACEMENT', 'Pick one of the listed groups.', { fieldErrors: { replacementGroupId: 'Pick one of the listed groups.' } })
  const label = `${item.course.code} ${LABEL[item.componentType]} ${alternative.groupNumber}`
  if (alternative.remainingCapacity <= 0) refuse(409, 'SEAT_TAKEN', `${label} has no seats left. The list was refreshed; pick another group.`)
  if (alternative.clashes.length) {
    const clash = alternative.clashes[0]
    refuse(409, 'SLOT_CLASH', `${label} clashes with the student's ${clash.code} ${LABEL[clash.type]} on ${clash.day}, slot ${clash.slot}.`)
  }
  applySlotChange(item.student.id, item.course.id, item.componentType, replacementGroupId)
  item.status = 'APPROVED'
  item.response = { note: note || null, decidedAt: now(), decidedBy: actor(), replacementGroup: withSeats(groupById(item.course.id, item.componentType, replacementGroupId)) }
  return { request: item }
}

export function rejectRequest(requestId, { note }) {
  const item = find(requestId)
  if (item.status !== 'PENDING') refuse(409, 'NOT_PENDING', 'This request was already decided or withdrawn.')
  item.status = 'REJECTED'
  item.response = { note: note || null, decidedAt: now(), decidedBy: actor(), replacementGroup: null }
  return { request: item }
}

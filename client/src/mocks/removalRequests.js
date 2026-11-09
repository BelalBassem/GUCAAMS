import { courseById } from './advisingCourses.js'
import { dropMandatory, mandatoryCoursesOf } from './advisingSchedules.js'
import { actor, mockStudent, nextId, now, refuse, studentRef } from './mockServer.js'

// Fake mandatory-course removal requests (services/mandatoryRemovalService.js, Mazen).
// Rules (64-69): an Advisor asks with a reason type and an explanation; one
// pending request per course; a Coordinator approves or rejects with a note;
// approval takes the course off the mandatory list and out of any unprocessed draft.

const REASONS = ['MAKEUP_ELIGIBILITY', 'OVER_157_HOURS', 'RESTRICTED_PAIR']

const request = (id, studentId, courseId, reasonType, explanation, extra) => {
  const { code, name } = courseById(courseId)
  return {
    _id: id,
    status: 'PENDING',
    student: studentRef(studentId),
    advisor: mockStudent(studentId).advisor,
    course: { id: courseId, code, name },
    reasonType,
    explanation,
    submittedAt: now(),
    decision: null,
    ...extra,
  }
}

const REQUESTS = [
  request('rm-301', 'stu-draft', 'c-math301', 'MAKEUP_ELIGIBILITY', 'She sat the makeup exam in Summer 2026; the result is pending, so the course is wrongly marked as not attended.', { submittedAt: '2026-10-15T09:00:00+03:00' }),
  request('rm-302', 'stu-none', 'c-csen301', 'OVER_157_HOURS', 'She has completed 159 credit hours, so this failed course no longer has to be repeated.', { submittedAt: '2026-10-16T13:45:00+03:00' }),
  request('rm-290', 'u-advising', 'c-math301', 'RESTRICTED_PAIR', 'He took MATH 302 instead, which is the restricted pair of MATH 301.', {
    status: 'REJECTED', submittedAt: '2026-10-05T10:00:00+03:00',
    decision: { note: 'MATH 302 is not the restricted pair for the CS plan; MATH 301 stays mandatory.', decidedAt: '2026-10-06T11:20:00+03:00', decidedBy: { fullName: 'Dr. Karim Nabil', role: 'COORDINATOR' } },
  }),
]

const find = (requestId) => REQUESTS.find((item) => item._id === requestId) ?? refuse(404, 'NOT_FOUND', 'This request does not exist.')

export function listRequests({ studentId } = {}) {
  return { requests: REQUESTS.filter((item) => !studentId || item.student.id === studentId) }
}

export function getRequest(requestId) {
  return { request: find(requestId) }
}

export function createRequest({ studentId, courseId, reasonType, explanation }) {
  if (!mandatoryCoursesOf(studentId).some((course) => course.courseId === courseId)) refuse(409, 'NOT_MANDATORY', 'This course is not on the student’s mandatory list.')
  if (!REASONS.includes(reasonType)) refuse(400, 'INVALID_REASON', 'Choose a reason.', { fieldErrors: { reasonType: 'Choose a reason.' } })
  if (String(explanation ?? '').trim().length < 10) refuse(400, 'EXPLANATION_REQUIRED', 'Explain the request in at least 10 characters.', { fieldErrors: { explanation: 'Explain the request in at least 10 characters.' } })
  if (REQUESTS.some((item) => item.student.id === studentId && item.course.id === courseId && item.status === 'PENDING')) refuse(409, 'REQUEST_ALREADY_PENDING', 'A removal request for this course is already waiting for the Coordinator.')
  const created = request(nextId('rm'), studentId, courseId, reasonType, explanation.trim(), {})
  REQUESTS.unshift(created)
  return { request: created }
}

export function decideRequest(requestId, status, note) {
  const item = find(requestId)
  if (item.status !== 'PENDING') refuse(409, 'NOT_PENDING', 'This request was already decided.')
  item.status = status
  item.decision = { note: note || null, decidedAt: now(), decidedBy: actor() }
  if (status === 'APPROVED') dropMandatory(item.student.id, item.course.id)
  return { request: item }
}

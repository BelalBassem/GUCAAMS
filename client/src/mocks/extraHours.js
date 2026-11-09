import { courseById } from './advisingCourses.js'
import { actor, mockStudent, nextId, now, refuse, studentRef } from './mockServer.js'
import { chargeForRequest, createCharge } from './payments.js'

// Fake extra-hours requests (services/extraHoursService.js, Mazen).
// Rules (83-87): no extra hours on probation; at most 34 hours in total; at
// most 3 above the allowance unless the student graduates within a year.
// Repeated-course hour EGP 1,000, new-course hour EGP 800.

const PRICES = { REPEATED: 1000, NEW: 800 }
const MAX_TOTAL = 34
const MAX_ABOVE = 3
const REPEATED = ['c-csen301', 'c-math301']

// Allowance (59): 34 h semesters 3-4, 30 h 5-6, 28 h 7, 24 h from 8; probation 25% less, rounded up.
export function creditAllowance(semester, probation) {
  const base = semester <= 4 ? 34 : semester <= 6 ? 30 : semester === 7 ? 28 : 24
  return probation ? Math.ceil(base * 0.75) : base
}

const lineFor = (courseId, hours) => {
  const course = courseById(courseId) ?? refuse(400, 'UNKNOWN_COURSE', 'One of the courses does not exist.')
  const repeated = REPEATED.includes(courseId)
  const pricePerHour = repeated ? PRICES.REPEATED : PRICES.NEW
  return { courseId, code: course.code, name: course.name, hours, repeated, pricePerHour, subtotal: hours * pricePerHour }
}

function checksFor(studentId, totalHours, selectedHours = 0) {
  const student = mockStudent(studentId)
  const allowance = creditAllowance(student.semester, student.probation)
  const graduating = student.semester >= 8
  return [
    { key: 'NOT_ON_PROBATION', label: 'Not on probation', passed: !student.probation, message: student.probation ? 'Students on probation cannot receive extra hours.' : null },
    { key: 'MAX_TOTAL', label: `At most ${MAX_TOTAL} hours in total`, passed: selectedHours + totalHours <= MAX_TOTAL || selectedHours === 0, message: null },
    { key: 'MAX_ABOVE_ALLOWANCE', label: graduating ? 'Graduating within a year: no +3 limit' : `At most ${MAX_ABOVE} hours above the ${allowance}-hour allowance`, passed: graduating || totalHours <= MAX_ABOVE, message: !graduating && totalHours > MAX_ABOVE ? `${totalHours} hours requested; the limit is ${MAX_ABOVE}.` : null },
  ]
}

const request = (id, studentId, lines, extra) => {
  const totalHours = lines.reduce((sum, item) => sum + item.hours, 0)
  return {
    _id: id,
    student: studentRef(studentId),
    advisor: mockStudent(studentId).advisor,
    courses: lines,
    totalHours,
    totalCost: lines.reduce((sum, item) => sum + item.subtotal, 0),
    checks: checksFor(studentId, totalHours),
    note: '',
    decision: 'PENDING',
    decisionNote: null,
    decidedAt: null,
    decidedBy: null,
    submittedAt: now(),
    ...extra,
  }
}

const REQUESTS = [
  request('xh-101', 'u-advising', [lineFor('c-huma501', 2)], { note: 'Needs HUMA 501 to stay on track for graduation.', decision: 'APPROVED', decisionNote: 'Approved. Two hours only.', decidedAt: '2026-10-14T12:00:00+03:00', decidedBy: { fullName: 'Dr. Karim Nabil', role: 'COORDINATOR' }, submittedAt: '2026-10-13T10:00:00+03:00' }),
  request('xh-095', 'stu-draft', [lineFor('c-csen503', 3)], { decision: 'APPROVED', decisionNote: 'Fine.', decidedAt: '2026-10-09T11:00:00+03:00', decidedBy: { fullName: 'Dr. Karim Nabil', role: 'COORDINATOR' }, submittedAt: '2026-10-08T09:30:00+03:00' }),
  request('xh-102', 'stu-draft', [lineFor('c-csen301', 1)], { note: 'Repeat CSEN 301 alongside the plan.', submittedAt: '2026-10-15T14:20:00+03:00' }),
  request('xh-103', 'stu-none', [lineFor('c-huma501', 2)], { decision: 'WITHDRAWN', submittedAt: '2026-10-11T08:00:00+03:00' }),
]

const find = (requestId) => REQUESTS.find((item) => item._id === requestId) ?? refuse(404, 'NOT_FOUND', 'This request does not exist.')
const withSettlement = (item) => {
  const charge = chargeForRequest(item._id)
  return { ...item, settlementOption: charge?.settlementOption ?? null, settlementStatus: charge?.settlementStatus ?? null }
}

export function listRequests({ studentId } = {}) {
  return { requests: REQUESTS.filter((item) => !studentId || item.student.id === studentId).map(withSettlement) }
}

export function getRequest(requestId) {
  return { request: withSettlement(find(requestId)) }
}

// Approved hours of a student's requests this term, for the builder's credit meter.
export const approvedExtraHours = (studentId) => REQUESTS.filter((item) => item.student.id === studentId && item.decision === 'APPROVED' && !['CANCELLED', 'REFUNDED'].includes(chargeForRequest(item._id)?.settlementStatus)).reduce((sum, item) => sum + item.totalHours, 0)

// What still blocks processing a student's schedule.
export function extraHoursBlockers(studentId) {
  const mine = REQUESTS.filter((item) => item.student.id === studentId)
  return {
    pendingApproval: mine.some((item) => item.decision === 'PENDING'),
    paymentChoice: mine.some((item) => item.decision === 'APPROVED' && ['AWAITING_PAYMENT_CHOICE', 'FAILED'].includes(chargeForRequest(item._id)?.settlementStatus)),
  }
}

export function getOptions(studentId) {
  const student = mockStudent(studentId)
  const allowance = creditAllowance(student.semester, student.probation)
  return {
    probation: student.probation,
    allowance,
    graduatingWithinYear: student.semester >= 8,
    maxTotal: MAX_TOTAL,
    maxAboveAllowance: student.semester >= 8 ? null : MAX_ABOVE,
    prices: PRICES,
    courses: ['c-csen301', 'c-math301', 'c-csen501', 'c-csen503', 'c-dmet502', 'c-huma501'].map((courseId) => {
      const course = courseById(courseId)
      return { courseId, code: course.code, name: course.name, creditHours: course.creditHours, repeated: REPEATED.includes(courseId) }
    }),
  }
}

export function createRequest({ studentId, courses, note }) {
  const student = mockStudent(studentId)
  if (student.probation) refuse(409, 'PROBATION_NOT_ALLOWED', 'This student is on probation and cannot receive extra hours.')
  if (REQUESTS.some((item) => item.student.id === studentId && item.decision === 'PENDING')) refuse(409, 'REQUEST_ALREADY_PENDING', 'This student already has an extra-hours request waiting for a decision.')
  const lines = courses.map((item) => lineFor(item.courseId, item.hours))
  const totalHours = lines.reduce((sum, item) => sum + item.hours, 0)
  if (totalHours < 1) refuse(400, 'NO_HOURS', 'Request at least one hour.')
  if (student.semester < 8 && totalHours > MAX_ABOVE) refuse(409, 'EXTRA_HOURS_LIMIT', `At most ${MAX_ABOVE} hours above the allowance can be requested; this request has ${totalHours}.`)
  const created = request(nextId('xh'), studentId, lines, { note: note ?? '' })
  REQUESTS.unshift(created)
  return { request: withSettlement(created) }
}

export function withdrawRequest(requestId) {
  const item = find(requestId)
  if (item.decision !== 'PENDING') refuse(409, 'ALREADY_DECIDED', 'The Coordinator already decided on this request, so it can no longer be withdrawn.')
  item.decision = 'WITHDRAWN'
  return { request: withSettlement(item) }
}

export function decideRequest(requestId, decision, note) {
  const item = find(requestId)
  if (item.decision !== 'PENDING') refuse(409, 'ALREADY_DECIDED', 'This request was already decided or withdrawn.')
  Object.assign(item, { decision, decisionNote: note || null, decidedAt: now(), decidedBy: actor() })
  if (decision === 'APPROVED') createCharge(item._id, item.student.id, item.courses)
  return { request: withSettlement(item) }
}

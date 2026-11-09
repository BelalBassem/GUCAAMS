import { actor, ME_ADVISING, mockStudent, nextId, now, refuse, studentRef } from './mockServer.js'

// Fake graduation plans and exit-exam requests (services/graduationPlanService.js, Menna).
// Rules (103-115): the plan covers the next three terms; every remaining course
// is placed, respecting season, prerequisite order and each term's credit
// limit; drafts are private to their Advisor and never in the queue; a
// submitted plan is read-only; an approved exit exam may replace the single
// failed course that can't be placed; a rejected plan can be edited again;
// students see only an accepted plan.

const TERMS = [
  { key: 'SPRING', name: 'Spring 2027', season: 'SPRING', creditLimit: 30 },
  { key: 'SUMMER', name: 'Summer 2027', season: 'SUMMER', creditLimit: 12 },
  { key: 'WINTER', name: 'Winter 2027', season: 'WINTER', creditLimit: 12 },
]

const C = (courseId, code, name, creditHours, seasons, prerequisites = [], failed = false) => ({ courseId, code, name, creditHours, seasons, prerequisites, failed })
const REMAINING = [
  C('g-csen601', 'CSEN 601', 'Computer System Architecture', 4, ['WINTER', 'SPRING']),
  C('g-csen602', 'CSEN 602', 'Operating Systems', 4, ['SPRING', 'WINTER'], ['CSEN 601']),
  C('g-csen603', 'CSEN 603', 'Software Engineering', 4, ['WINTER']),
  C('g-csen604', 'CSEN 604', 'Data Bases II', 4, ['SPRING']),
  C('g-csen704', 'CSEN 704', 'Advanced Computer Lab', 4, ['WINTER', 'SUMMER'], ['CSEN 601']),
  C('g-huma601', 'HUMA 601', 'Introduction to Management', 2, ['WINTER', 'SPRING', 'SUMMER']),
  C('g-csen301', 'CSEN 301', 'Data Structures and Algorithms', 4, ['WINTER'], [], true),
]
const remainingById = (courseId) => REMAINING.find((course) => course.courseId === courseId)

const plan = (id, studentId, status, placements, extra) => ({
  _id: id,
  status,
  student: studentRef(studentId),
  advisor: mockStudent(studentId).advisor,
  placements,
  exitExam: null,
  createdAt: '2026-10-01T10:00:00+03:00',
  updatedAt: '2026-10-01T10:00:00+03:00',
  submittedAt: null,
  decision: null,
  ...extra,
})

const FULL = [['g-csen601', 'SPRING'], ['g-csen604', 'SPRING'], ['g-huma601', 'SUMMER'], ['g-csen602', 'WINTER'], ['g-csen603', 'WINTER']]
const P = (pairs) => pairs.map(([courseId, termKey]) => ({ courseId, termKey }))

const PLANS = [
  // Winter 2027 is full (12 of 12 hours), so the failed CSEN 301 (Winter only) goes to an exit exam.
  plan('gp-401', 'stu-none', 'SUBMITTED', P([...FULL, ['g-csen704', 'WINTER']]), {
    submittedAt: '2026-10-16T12:00:00+03:00', updatedAt: '2026-10-16T12:00:00+03:00',
    exitExam: { status: 'PENDING', courseId: 'g-csen301', reason: 'CSEN 301 is offered in Winter only, and Winter 2027 is at its 12-hour limit with courses she needs to graduate.', requestedAt: '2026-10-16T11:50:00+03:00', response: null },
  }),
  plan('gp-402', 'stu-draft', 'DRAFT', P([['g-csen601', 'SPRING'], ['g-csen603', 'WINTER']]), { updatedAt: '2026-10-17T09:00:00+03:00' }),
  plan('gp-403', ME_ADVISING, 'ACCEPTED', P([...FULL, ['g-csen704', 'SUMMER'], ['g-csen301', 'WINTER']]), {
    submittedAt: '2026-10-12T10:00:00+03:00', updatedAt: '2026-10-13T15:00:00+03:00',
    decision: { note: 'Accepted. Keep the Summer term light.', decidedAt: '2026-10-13T15:00:00+03:00', decidedBy: { fullName: 'Dr. Karim Nabil', role: 'COORDINATOR' } },
  }),
  plan('gp-404', 'stu-farah', 'REJECTED', P([['g-csen602', 'SPRING'], ['g-csen601', 'WINTER']]), {
    submittedAt: '2026-10-10T10:00:00+03:00', updatedAt: '2026-10-11T09:00:00+03:00',
    decision: { note: 'CSEN 602 needs CSEN 601 first. Swap them and resubmit.', decidedAt: '2026-10-11T09:00:00+03:00', decidedBy: { fullName: 'Dr. Karim Nabil', role: 'COORDINATOR' } },
  }),
]

const find = (planId) => PLANS.find((item) => item._id === planId) ?? refuse(404, 'NOT_FOUND', 'This graduation plan does not exist.')

// Problems with a set of placements: [{ courseId, message }]
function problemsOf(placements) {
  const problems = []
  const order = (termKey) => TERMS.findIndex((term) => term.key === termKey)
  for (const placement of placements) {
    const course = remainingById(placement.courseId) ?? refuse(400, 'UNKNOWN_COURSE', 'One of the courses is not a remaining course.')
    const term = TERMS.find((item) => item.key === placement.termKey) ?? refuse(400, 'UNKNOWN_TERM', 'One of the terms is not in the plan.')
    if (!course.seasons.includes(term.season)) problems.push({ courseId: course.courseId, message: `${course.code} is not offered in ${term.name.split(' ')[0]}.` })
    for (const code of course.prerequisites) {
      const before = placements.find((other) => remainingById(other.courseId)?.code === code)
      if (before && order(before.termKey) >= order(placement.termKey)) problems.push({ courseId: course.courseId, message: `${course.code} needs ${code} in an earlier term.` })
    }
  }
  for (const term of TERMS) {
    const hours = placements.filter((placement) => placement.termKey === term.key).reduce((sum, placement) => sum + remainingById(placement.courseId).creditHours, 0)
    if (hours > term.creditLimit) problems.push({ courseId: null, message: `${term.name} has ${hours} credit hours; the limit is ${term.creditLimit}.` })
  }
  return problems
}

function toServer(item) {
  const placed = new Set(item.placements.map((placement) => placement.courseId))
  return {
    ...item,
    terms: TERMS.map((term) => ({ ...term, courses: item.placements.filter((placement) => placement.termKey === term.key).map((placement) => remainingById(placement.courseId)) })),
    unplaced: REMAINING.filter((course) => !placed.has(course.courseId)),
    exitExam: item.exitExam && { ...item.exitExam, course: remainingById(item.exitExam.courseId) },
    problems: problemsOf(item.placements),
  }
}

function requireEditable(item) {
  if (!['DRAFT', 'REJECTED'].includes(item.status)) refuse(409, 'PLAN_LOCKED', 'A submitted plan is read-only.')
}

function checkPlacements(placements) {
  const problems = problemsOf(placements)
  if (problems.length) refuse(400, 'INVALID_PLACEMENT', problems[0].message, { problems })
}

// ---- Advisor

export function getOptions() {
  return { terms: TERMS, remainingCourses: REMAINING }
}

export function getPlanForStudent(studentId) {
  const item = PLANS.find((entry) => entry.student.id === studentId)
  return { plan: item ? toServer(item) : null }
}

export function createPlan(studentId, placements) {
  if (PLANS.some((entry) => entry.student.id === studentId)) refuse(409, 'PLAN_EXISTS', 'This student already has a graduation plan.')
  checkPlacements(placements)
  const created = plan(nextId('gp'), studentId, 'DRAFT', placements, { createdAt: now(), updatedAt: now(), advisor: { id: actor().id, fullName: actor().fullName, email: actor().email } })
  PLANS.push(created)
  return { plan: toServer(created) }
}

export function updatePlan(planId, placements) {
  const item = find(planId)
  requireEditable(item)
  checkPlacements(placements)
  Object.assign(item, { placements, status: 'DRAFT', updatedAt: now() })
  return { plan: toServer(item) }
}

export function deletePlan(planId) {
  const item = find(planId)
  requireEditable(item)
  PLANS.splice(PLANS.indexOf(item), 1)
  return {}
}

export function submitPlan(planId) {
  const item = find(planId)
  requireEditable(item)
  checkPlacements(item.placements)
  const unplaced = toServer(item).unplaced
  const coveredByExam = unplaced.length === 1 && unplaced[0].failed && item.exitExam?.courseId === unplaced[0].courseId && item.exitExam.status === 'APPROVED'
  if (unplaced.length && !coveredByExam) refuse(409, 'PLAN_INCOMPLETE', `Place every remaining course first: ${unplaced.map((course) => course.code).join(', ')}.`, { unplaced: unplaced.map((course) => course.courseId) })
  Object.assign(item, { status: 'SUBMITTED', submittedAt: now(), updatedAt: now(), decision: null })
  return { plan: toServer(item) }
}

export function requestExitExam(planId, { courseId, reason }) {
  const item = find(planId)
  requireEditable(item)
  const unplacedFailed = toServer(item).unplaced.filter((course) => course.failed)
  if (unplacedFailed.length !== 1 || unplacedFailed[0].courseId !== courseId) refuse(409, 'EXIT_EXAM_NOT_ALLOWED', 'An exit exam is only possible for the single remaining failed course that cannot be placed.')
  if (String(reason ?? '').trim().length < 10) refuse(400, 'REASON_REQUIRED', 'Give a reason of at least 10 characters.', { fieldErrors: { reason: 'Give a reason of at least 10 characters.' } })
  item.exitExam = { status: 'PENDING', courseId, reason: reason.trim(), requestedAt: now(), response: null }
  return { plan: toServer(item) }
}

// ---- Queue (Advisor: own submitted plans; Coordinator: all). Drafts never.

export function listPlans() {
  return { plans: PLANS.filter((item) => item.status !== 'DRAFT').map(toServer) }
}

export function getPlan(planId) {
  const item = find(planId)
  if (item.status === 'DRAFT') refuse(404, 'NOT_FOUND', 'This graduation plan does not exist.')
  return { plan: toServer(item) }
}

export function decidePlan(planId, status, note) {
  const item = find(planId)
  if (item.status !== 'SUBMITTED') refuse(409, 'NOT_SUBMITTED', 'Only a submitted plan can be accepted or rejected.')
  if (status === 'ACCEPTED' && item.exitExam?.status === 'PENDING') refuse(409, 'EXIT_EXAM_PENDING', 'Decide on the exit-exam request first.')
  Object.assign(item, { status, updatedAt: now(), decision: { note: note || null, decidedAt: now(), decidedBy: actor() } })
  return { plan: toServer(item) }
}

export function decideExitExam(planId, status, note) {
  const item = find(planId)
  if (item.exitExam?.status !== 'PENDING') refuse(409, 'NOT_PENDING', 'There is no pending exit-exam request on this plan.')
  item.exitExam = { ...item.exitExam, status, response: { note: note || null, decidedAt: now(), decidedBy: actor() } }
  return { plan: toServer(item) }
}

// ---- Student

export function getMyPlan() {
  const item = PLANS.find((entry) => entry.student.id === ME_ADVISING && entry.status === 'ACCEPTED')
  return { plan: item ? toServer(item) : null }
}

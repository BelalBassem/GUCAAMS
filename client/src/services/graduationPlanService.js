import * as fake from '../mocks/graduationPlans.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// Graduation plans and exit-exam requests.
// Advisor: the Graduation Plan hub tab and its exit-exam dialog (Alaa, 103-108).
// Advisor and Coordinator: /graduation-plans and /:planId (Alaa, 109-113).
// Advising Student: /graduation-plan (Alaa, 114, 115).
//
// Contract status: PROPOSED with Menna, not agreed. Answers from
// mocks/graduationPlans.js while VITE_USE_MOCKS=true.
//
// Rules: the plan covers the next Winter, Spring and Summer; every remaining
// course is placed respecting season, prerequisite order and each term's
// credit limit; a draft is private to the Advisor who made it and never in
// the queue; a submitted plan is read-only; an approved exit exam may replace
// the single failed course that can't be placed; a rejected plan can be
// edited and submitted again; a student sees only an accepted plan.
//
//   course:     { courseId, code, name, creditHours, seasons, prerequisites: [code], failed }
//   placement:  { courseId, termKey }   what the editor sends
//   plan:
//     { id, status (GRADUATION_PLAN_STATUS), student, advisor,
//       terms: [{ key ('SPRING'), name ('Spring 2027'), season, creditLimit, courses: [course] }],
//       unplaced: [course], placements: [placement],
//       problems: [{ courseId | null, message }],   the server's own checks
//       exitExam: { status (EXIT_EXAM_STATUS), courseId, course, reason, requestedAt,
//                   response: { note, decidedAt, decidedBy } | null } | null,
//       createdAt, updatedAt, submittedAt | null,
//       decision: { note, decidedAt, decidedBy: { fullName, role } } | null }

const toCourse = (course) => ({ ...course, courseId: String(course.courseId ?? course._id), prerequisites: course.prerequisites ?? [], failed: Boolean(course.failed) })

export function toGraduationPlan(plan) {
  if (!plan) return null
  return {
    id: String(plan._id ?? plan.id),
    status: toStatus(plan.status),
    student: plan.student ? { ...plan.student, id: String(plan.student.id ?? plan.student._id) } : null,
    advisor: plan.advisor ? { ...plan.advisor, id: String(plan.advisor.id ?? plan.advisor._id) } : null,
    terms: plan.terms.map((term) => ({ ...term, courses: term.courses.map(toCourse) })),
    unplaced: (plan.unplaced ?? []).map(toCourse),
    placements: (plan.placements ?? []).map((placement) => ({ courseId: String(placement.courseId), termKey: placement.termKey })),
    problems: plan.problems ?? [],
    exitExam: plan.exitExam ? { ...plan.exitExam, status: toStatus(plan.exitExam.status), courseId: String(plan.exitExam.courseId), course: plan.exitExam.course ? toCourse(plan.exitExam.course) : null } : null,
    createdAt: plan.createdAt ?? null,
    updatedAt: plan.updatedAt ?? null,
    submittedAt: plan.submittedAt ?? null,
    decision: plan.decision ?? null,
  }
}

const fromPlan = (data) => toGraduationPlan(data.plan)

// ---- Advisor: the editor

// GET /students/:studentId/graduation-plan/options   (req 103)
// Server:   { terms: [{ key, name, season, creditLimit }], remainingCourses: [course] }
// Returns:  the same
export async function getGraduationPlanOptions(studentId) {
  const data = await mockOr(() => fake.getOptions(studentId), () => apiClient.get(`/students/${studentId}/graduation-plan/options`))
  return { terms: data.terms, remainingCourses: data.remainingCourses.map(toCourse) }
}

// GET /graduation-plans?studentId=   (req 103)
// The student's plan: the signed-in Advisor's own draft, or a plan in any
// other state. Another Advisor's draft is never returned.
// Server:   { plan | null }
// Returns:  plan | null
export async function getStudentGraduationPlan(studentId) {
  return fromPlan(await mockOr(() => fake.getPlanForStudent(studentId), () => apiClient.get('/graduation-plans', { params: { studentId } })))
}

// POST /graduation-plans   (req 104)
// Request:  { studentId, placements }   a draft may be incomplete
// Server:   201 { plan }
// Errors:   409 PLAN_EXISTS; 400 INVALID_PLACEMENT { problems }
export async function createGraduationPlan(studentId, placements) {
  return fromPlan(await mockOr(() => fake.createPlan(studentId, placements), () => apiClient.post('/graduation-plans', { studentId, placements })))
}

// PUT /graduation-plans/:id   (req 105)
// Request:  { placements }   a rejected plan becomes a draft again
// Server:   { plan }
// Errors:   409 PLAN_LOCKED (submitted or accepted); 400 INVALID_PLACEMENT { problems }
export async function updateGraduationPlan(planId, placements) {
  return fromPlan(await mockOr(() => fake.updatePlan(planId, placements), () => apiClient.put(`/graduation-plans/${planId}`, { placements })))
}

// DELETE /graduation-plans/:id   (req 105)
// Server:   204
// Errors:   409 PLAN_LOCKED
export async function deleteGraduationPlan(planId) {
  await mockOr(() => fake.deletePlan(planId), () => apiClient.delete(`/graduation-plans/${planId}`))
  return null
}

// POST /graduation-plans/:id/submit   (req 106)
// Server:   { plan }   status SUBMITTED, read-only from now on
// Errors:   409 PLAN_INCOMPLETE { unplaced: [courseId] } (unless the only one is a failed course
//           with an approved exit exam); 400 INVALID_PLACEMENT; 409 PLAN_LOCKED
export async function submitGraduationPlan(planId) {
  return fromPlan(await mockOr(() => fake.submitPlan(planId), () => apiClient.post(`/graduation-plans/${planId}/submit`)))
}

// POST /graduation-plans/:id/exit-exam   (req 108)
// Only with exactly one remaining failed course that can't be placed.
// Request:  { courseId, reason }
// Server:   { plan }
// Errors:   409 EXIT_EXAM_NOT_ALLOWED; 400 REASON_REQUIRED (fieldErrors.reason)
export async function requestExitExam(planId, { courseId, reason }) {
  return fromPlan(await mockOr(() => fake.requestExitExam(planId, { courseId, reason }), () => apiClient.post(`/graduation-plans/${planId}/exit-exam`, { courseId, reason })))
}

// ---- Advisor (own submitted plans) and Coordinator (all): the queue

// GET /graduation-plans   (reqs 109, 110)
// Submitted, accepted and rejected plans; never drafts.
// Server:   { plans: [plan] }
// Returns:  [plan]
export async function getGraduationPlans() {
  const data = await mockOr(() => fake.listPlans(), () => apiClient.get('/graduation-plans'))
  return data.plans.map(toGraduationPlan)
}

// GET /graduation-plans/:id   (req 111)
// Server:   { plan }
// Errors:   404 a draft, or no such plan
export async function getGraduationPlan(planId) {
  return fromPlan(await mockOr(() => fake.getPlan(planId), () => apiClient.get(`/graduation-plans/${planId}`)))
}

// POST /graduation-plans/:id/accept   and   /reject   (Coordinator; req 112)
// Request:  { note }
// Server:   { plan }
// Errors:   409 NOT_SUBMITTED; 409 EXIT_EXAM_PENDING (accept only: decide the exam first)
export async function acceptGraduationPlan(planId, { note }) {
  return fromPlan(await mockOr(() => fake.decidePlan(planId, 'ACCEPTED', note), () => apiClient.post(`/graduation-plans/${planId}/accept`, { note })))
}

export async function rejectGraduationPlan(planId, { note }) {
  return fromPlan(await mockOr(() => fake.decidePlan(planId, 'REJECTED', note), () => apiClient.post(`/graduation-plans/${planId}/reject`, { note })))
}

// POST /graduation-plans/:id/exit-exam/approve   and   /reject   (Coordinator; req 113)
// Request:  { note }
// Server:   { plan }
// Errors:   409 NOT_PENDING
export async function approveExitExam(planId, { note }) {
  return fromPlan(await mockOr(() => fake.decideExitExam(planId, 'APPROVED', note), () => apiClient.post(`/graduation-plans/${planId}/exit-exam/approve`, { note })))
}

export async function rejectExitExam(planId, { note }) {
  return fromPlan(await mockOr(() => fake.decideExitExam(planId, 'REJECTED', note), () => apiClient.post(`/graduation-plans/${planId}/exit-exam/reject`, { note })))
}

// ---- Advising Student

// GET /graduation-plans/me   (reqs 114, 115)
// Server:   { plan | null }   the accepted plan only; null before acceptance
// Returns:  plan | null
export async function getMyGraduationPlan() {
  return fromPlan(await mockOr(() => fake.getMyPlan(), () => apiClient.get('/graduation-plans/me')))
}

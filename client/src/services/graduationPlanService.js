import apiClient from './apiClient.js'
import { toStatus } from './authService.js'

// Graduation plans and exit-exam requests.
// Advisor: the Graduation Plan hub tab and its exit-exam dialog (Alaa, 103-108).
// Advisor and Coordinator: /graduation-plans and /:planId (Alaa, 109-113).
// Advising Student: /graduation-plan (Alaa, 114, 115).
//
// Contract status: agreed with Menna, read from server/controllers/graduationPlanController.js,
// exitExamController.js and config/graduationPlanning.js (14 Nov 2026). Always calls the server.
// The server's shapes are adapted here so the pages keep one plan shape.
//
// Rules the server enforces: a plan places every remaining required course, and the pooled
// number of electives across four terms starting with the active planning term (or after a makeup term),
// respecting the catalogue's usual Winter/Spring season, prerequisite order, corequisites and each
// term's credit limit. A Winter or Spring may go up to 34 hours; hours above the standard
// allowance are the extra hours (83) to request for that term. A Summer round allows 10.
// Probation students get 25% less and no increase. A draft may be incomplete but never
// invalid, and is private to the Advisor who created it. Only the student's assigned Advisor
// plans. A submitted plan is read-only. A rejected plan returns to its Advisor as a DRAFT
// with the Coordinator's note in its reviews. An approved exit exam replaces its course.
// A student sees only an accepted plan.
//
//   course:   { courseId, code, name, creditHours, courseType, elective, usualSeason, confirmedSummerTerms,
//               summerOfferingConfirmed (for placements),
//               prerequisites: [code], corequisites: [code], failed }
//   term:     { key (= name), name ('Spring 2027'), season, semester, standardLimit, creditLimit,
//               plannedHours, extraHoursNeeded, courses: [course] }
//   plan:
//     { id, status (DRAFT | SUBMITTED | ACCEPTED), student, advisor,
//       terms: [term], placements: [{ courseId, termKey }],
//       unplaced: [course]   required courses not placed yet (an exam-covered course excluded)
//       complete, electives: { required, planned },
//       problems: [{ courseId | null, term, code, message }],   the server's own checks
//       exitExam: exitExam | null,   the student's latest exit-exam request
//       decision: { decision ('ACCEPTED' | 'REJECTED'), note, decidedAt } | null   latest review
//       reviews: [decision], returned (rejected and back to DRAFT),
//       createdAt, updatedAt, submittedAt | null }
//   exitExam:
//     { id, status (EXIT_EXAM_STATUS), courseId, course: { courseId, code, name } | null,
//       reasonType (EXIT_EXAM_REASON_TYPES), reason (the explanation), student, requestedBy,
//       requestedAt, response: { note, decidedAt, decidedBy } | null }
//
// Errors: { error } with the HTTP status; a rejected placement is 400 with details.problems,
// an incomplete submission 409 with details.missing and details.electives.

const idOf = (value) => (value == null ? null : String(value.id ?? value._id ?? value))

const toCourse = (course, extra = {}) => ({
  courseId: idOf(course),
  code: course.code ?? '',
  name: course.name ?? '',
  creditHours: course.creditHours ?? 0,
  courseType: course.courseType ?? null,
  elective: Boolean(extra.elective),
  usualSeason: course.usualSeason ?? null,
  confirmedSummerTerms: course.confirmedSummerTerms ?? [],
  summerOfferingConfirmed: extra.summerOfferingConfirmed ?? null,
  prerequisites: course.prerequisites ?? [],
  corequisites: course.corequisites ?? [],
  failed: Boolean(extra.failed),
})

const toTerm = (term, courses = []) => ({
  key: term.name,
  name: term.name,
  season: term.season,
  semester: term.semester ?? null,
  standardLimit: term.standardLimit ?? term.creditLimit,
  creditLimit: term.creditLimit,
  plannedHours: term.plannedHours ?? courses.reduce((sum, course) => sum + course.creditHours, 0),
  extraHoursNeeded: term.extraHoursNeeded ?? 0,
  courses,
})

const toReview = (review) => ({ decision: review.decision, note: review.note ?? '', decidedAt: review.decidedAt ?? null })

export function toExitExam(request) {
  if (!request) return null
  return {
    id: idOf(request),
    status: toStatus(request.status),
    courseId: idOf(request.course),
    course: request.course ? { courseId: idOf(request.course), code: request.course.code, name: request.course.name } : null,
    reasonType: request.reasonType ?? null,
    reason: request.explanation ?? '',
    student: request.student ? { ...request.student, id: idOf(request.student) } : null,
    requestedBy: request.requestedBy ?? null,
    requestedAt: request.createdAt ?? null,
    response: request.status === 'PENDING' ? null : { note: request.responseNote ?? '', decidedAt: request.decidedAt ?? null, decidedBy: request.decidedBy ?? null },
  }
}

// The server plan (serializePlan), with the student's latest exit-exam request.
export function toGraduationPlan(plan, exitExam = null) {
  if (!plan) return null
  const entries = (plan.entries ?? []).map((entry) => ({
    term: entry.term,
    course: toCourse(entry.course, { summerOfferingConfirmed: entry.summerOfferingConfirmed }),
  }))
  const terms = (plan.terms ?? []).map((term) => toTerm(term, entries.filter((entry) => entry.term === term.name).map((entry) => entry.course)))
  const reviews = (plan.reviews ?? []).map(toReview)
  const decision = reviews.at(-1) ?? null
  return {
    id: idOf(plan),
    status: toStatus(plan.status),
    student: plan.student ? { ...plan.student, id: idOf(plan.student) } : null,
    advisor: plan.advisor ? { ...plan.advisor, id: idOf(plan.advisor) } : null,
    terms,
    placements: entries.map((entry) => ({ courseId: entry.course.courseId, termKey: entry.term })),
    unplaced: (plan.missing ?? []).map((course) => toCourse(course)),
    complete: plan.complete ?? null,
    electives: plan.electives ?? null,
    problems: (plan.problems ?? []).map((problem) => ({ courseId: problem.course ? idOf(problem.course) : null, term: problem.term ?? null, code: problem.code ?? null, message: problem.message })),
    exitExamCourse: plan.exitExamCourse ?? null,
    exitExam,
    decision,
    reviews,
    returned: plan.status === 'DRAFT' && decision?.decision === 'REJECTED',
    createdAt: plan.createdAt ?? null,
    updatedAt: plan.updatedAt ?? null,
    submittedAt: plan.submittedAt ?? null,
  }
}

const placementsToEntries = (placements) => placements.map(({ courseId, termKey }) => ({ courseId, term: termKey }))

// The latest exit-exam request of one student (Advisor: own students; Coordinator: any).
async function latestExitExam(studentId) {
  if (!studentId) return null
  const { data } = await apiClient.get('/exit-exam-requests', { params: { studentId } })
  return toExitExam(data.requests[0])
}

async function withExitExam(plan) {
  return toGraduationPlan(plan, await latestExitExam(idOf(plan.student)))
}

// ---- Advisor: the editor

// GET /graduation-plans/options/:studentId   (req 103; the student's assigned Advisor)
// What a plan for this student has to cover, plus their existing plan, if any.
// Server:   { student, terms, requiredCourses, electiveOptions, electiveSlots, exitExamCourse,
//             existingPlan: { id (null when another Advisor created it), status, createdByMe } | null }
// Returns:  { student, terms: [term], requiredCourses: [course], electiveOptions: [course],
//             electiveSlots, exitExamCourse: course | null, existingPlan }
// Errors:   403 not the assigned Advisor; 409 no active term, or the student's major or semester is missing
export async function getGraduationPlanOptions(studentId) {
  const { data } = await apiClient.get(`/graduation-plans/options/${studentId}`)
  return {
    student: data.student,
    terms: data.terms.map((term) => toTerm(term)),
    requiredCourses: data.requiredCourses.map((course) => toCourse(course)),
    electiveOptions: data.electiveOptions.map((course) => toCourse(course, { elective: true })),
    electiveSlots: data.electiveSlots ?? 0,
    exitExamCourse: data.exitExamCourse ? toCourse(data.exitExamCourse) : null,
    existingPlan: data.existingPlan ? { ...data.existingPlan, id: idOf(data.existingPlan.id) } : null,
  }
}

// GET /graduation-plans/:id   (reqs 103, 106, 110, 111)
// The creating Advisor sees it in any state; a Coordinator once it is submitted.
// Server:   plan
// Errors:   404 another Advisor's plan, a draft for a Coordinator, or no such plan
export async function getGraduationPlan(planId) {
  const { data } = await apiClient.get(`/graduation-plans/${planId}`)
  return withExitExam(data)
}

// POST /graduation-plans   (reqs 103, 106)
// Request:  { studentId, entries: [{ courseId, term }] }   a draft may be incomplete
// Server:   201 plan
// Errors:   409 the student already has a plan; 400 { problems } an invalid placement
export async function createGraduationPlan(studentId, placements) {
  const { data } = await apiClient.post('/graduation-plans', { studentId, entries: placementsToEntries(placements) })
  return withExitExam(data)
}

// PUT /graduation-plans/:id   (req 104)
// Request:  { entries }   replaces every placement of my draft
// Server:   plan
// Errors:   409 not a draft; 400 { problems }
export async function updateGraduationPlan(planId, placements) {
  const { data } = await apiClient.put(`/graduation-plans/${planId}`, { entries: placementsToEntries(placements) })
  return withExitExam(data)
}

// DELETE /graduation-plans/:id   (req 105)
// Server:   204
// Errors:   409 not a draft
export async function deleteGraduationPlan(planId) {
  await apiClient.delete(`/graduation-plans/${planId}`)
  return null
}

// POST /graduation-plans/:id/submit   (req 107)
// Server:   plan   status SUBMITTED, read-only from now on; Coordinators are notified (120)
// Errors:   409 incomplete { missing, electives } (an approved exit exam covers its course);
//           400 { problems }; 409 not a draft
export async function submitGraduationPlan(planId) {
  const { data } = await apiClient.post(`/graduation-plans/${planId}/submit`)
  return withExitExam(data)
}

// GET /exit-exam-requests/eligibility/:studentId   (req 108; the assigned Advisor)
// Server:   { eligible, reason | null, course | null, failedCourses: [{ id, code, name, failedAttempts,
//             isBeingRepeated }], reasonTypes }
// Returns:  { eligible, reason, course: course | null, failedCourseIds: [id], reasonTypes }
export async function getExitExamEligibility(studentId) {
  const { data } = await apiClient.get(`/exit-exam-requests/eligibility/${studentId}`)
  return {
    eligible: Boolean(data.eligible),
    reason: data.reason ?? null,
    course: data.course ? toCourse(data.course, { failed: true }) : null,
    failedCourseIds: (data.failedCourses ?? []).map(idOf),
    reasonTypes: data.reasonTypes ?? [],
  }
}

// POST /exit-exam-requests   (req 108; the assigned Advisor)
// For a student with exactly one remaining failed course that is not being repeated.
// Request:  { studentId, courseId, reasonType (NOT_OFFERED | NO_VALID_PLACEMENT | OTHER), explanation (<= 1000) }
// Server:   201 exit-exam request; Coordinators are notified (120)
// Errors:   409 not eligible, or a pending or approved request exists; 400 invalid input
export async function requestExitExam({ studentId, courseId, reasonType, explanation }) {
  const { data } = await apiClient.post('/exit-exam-requests', { studentId, courseId, reasonType, explanation })
  return toExitExam(data)
}

// ---- Advisor (own submitted plans) and Coordinator (all): the queue

// GET /graduation-plans   (reqs 110-112) and GET /exit-exam-requests
// Submitted and accepted plans (an Advisor sees the ones they submitted), newest first,
// each with its student's latest exit-exam request. Drafts and returned plans never appear.
// Server:   { plans: [{ id, status, terms: [name], plannedCourses, student, advisor, submittedAt,
//             lastReview, updatedAt }] }
// Returns:  [{ id, status, student, advisor, submittedAt, plannedCourses, decision, exitExam }]
export async function getGraduationPlans() {
  const [{ data: plans }, exams] = await Promise.all([apiClient.get('/graduation-plans'), getExitExamRequests()])
  const latestExam = new Map()
  for (const exam of exams) if (exam.student?.id && !latestExam.has(exam.student.id)) latestExam.set(exam.student.id, exam)
  return plans.plans.map((plan) => {
    const student = plan.student ? { ...plan.student, id: idOf(plan.student) } : null
    return {
      id: idOf(plan),
      status: toStatus(plan.status),
      student,
      advisor: plan.advisor ? { ...plan.advisor, id: idOf(plan.advisor) } : null,
      submittedAt: plan.submittedAt ?? null,
      plannedCourses: plan.plannedCourses ?? 0,
      decision: plan.lastReview ? toReview(plan.lastReview) : null,
      exitExam: student ? latestExam.get(student.id) ?? null : null,
    }
  })
}

// GET /exit-exam-requests?status=   (reqs 108, 109)
// Coordinator: every request. Advisor: requests of the students currently assigned to them. Newest first.
// Server:   { requests: [exit-exam request] }
export async function getExitExamRequests({ status } = {}) {
  const { data } = await apiClient.get('/exit-exam-requests', { params: status ? { status } : {} })
  return data.requests.map(toExitExam)
}

// PATCH /graduation-plans/:id/decision   (req 113; Coordinator)
// Request:  { decision ('ACCEPTED' | 'REJECTED'), responseNote (required, <= 1000) }
// Accepting records that the student graduates within one year (used by 83). Rejecting returns
// the plan to its Advisor as a draft with the note. The student is notified (117).
// Server:   plan
// Errors:   409 already decided; 404 a draft or no such plan
async function decideGraduationPlan(planId, decision, note) {
  const { data } = await apiClient.patch(`/graduation-plans/${planId}/decision`, { decision, responseNote: note })
  return withExitExam(data)
}
export const acceptGraduationPlan = (planId, { note }) => decideGraduationPlan(planId, 'ACCEPTED', note)
export const rejectGraduationPlan = (planId, { note }) => decideGraduationPlan(planId, 'REJECTED', note)

// PATCH /exit-exam-requests/:id/decision   (req 109; Coordinator)
// Request:  { decision ('APPROVED' | 'REJECTED'), responseNote (required, <= 1000) }
// Server:   exit-exam request; the student is notified (117)
// Errors:   409 already decided; 404 no such request
async function decideExitExam(requestId, decision, note) {
  const { data } = await apiClient.patch(`/exit-exam-requests/${requestId}/decision`, { decision, responseNote: note })
  return toExitExam(data)
}
export const approveExitExam = (requestId, { note }) => decideExitExam(requestId, 'APPROVED', note)
export const rejectExitExam = (requestId, { note }) => decideExitExam(requestId, 'REJECTED', note)

// ---- Advising Student

// GET /graduation-plans/me   (req 114)
// Server:   plan (accepted only, with only the accepting review); 404 before acceptance
// Returns:  plan | null
export async function getMyGraduationPlan() {
  try {
    const { data } = await apiClient.get('/graduation-plans/me')
    return toGraduationPlan(data)
  } catch (error) {
    if (error.status === 404) return null
    throw error
  }
}

// GET /exit-exam-requests/me   (req 115)
// Exit-exam requests submitted for me, newest first, with the Coordinator's response.
export async function getMyExitExamRequests() {
  const { data } = await apiClient.get('/exit-exam-requests/me')
  return data.requests.map(toExitExam)
}

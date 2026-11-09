import * as fake from '../mocks/advisingSchedules.js'
import { toComponentGroup } from '../utils/scheduleAdapters.js'
import { SESSION_TYPES } from '../utils/timetable.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// The advising schedule builder (student detail hub, Schedule Builder tab).
// Advisors and Coordinators, advising students only.
//
// Contract status: PROPOSED, not agreed. Owners: Belal (schedule, saving,
// validation, ready, process, reopen: 62, 71-74, 79-82), Mazen (course options
// and bachelor project: 60, 63, 70), Habiba (slot options and seats: 75-78).
// Every function answers from mocks/advisingSchedules.js while
// VITE_USE_MOCKS=true.
//
// Server conventions proposed for all of these: ids as `_id`, statuses as
// upper-case constants (DRAFT, READY_FOR_STUDENT_REVIEW ...), errors as
// { error, code } with the extra fields named below.
//
//   advisingSchedule (what the pages get):
//     { id, studentId, status (ADVISING_STATUS), version, term: { id, name },
//       courses: [{ id, code, name, creditHours, type, prerequisites, seasons,
//                   mandatory, mandatoryReason, bachelorProject,
//                   components: { LECTURE?: group | null, TUTORIAL?: group | null, LAB?: group | null } }],
//                   a component the course doesn't have is absent; one not picked yet is null
//       sessions: every picked group's sessions, for WeeklyTimetable,
//       credit: { allowed, approvedExtra, selected, bachelorHours, remaining },
//       visibleToStudent, updatedAt, updatedBy: { fullName, role } | null }
//   group: see toComponentGroup in utils/scheduleAdapters.js
//     { id, groupNumber, type, label ('T12'), sessions, maximumCapacity, assignedStudentCount, remainingCapacity }
//
// Server shape of a schedule:
//   { _id, studentId, status, version, term: { _id, name },
//     courses: [{ courseId, code, name, creditHours, courseType, prerequisites: [code], seasons,
//                 mandatory, mandatoryReason, bachelorProject,
//                 components: { LECTURE: { groupId, groupNumber, meetings: [{ day ('Sunday'), slot, room,
//                   weekPattern, instructors: [{ name }] }], maximumCapacity, assignedStudentCount,
//                   remainingCapacity } | null, ... } }],
//     credit: { allowed, approvedExtra, selected, bachelorHours, remaining },
//     visibleToStudent, updatedAt, updatedBy: { fullName, role } }
//
// Every change sends `expectedVersion`; a stale one answers 409 VERSION_CONFLICT.
// The credit allowance always comes from the server (rules of req 59).

const TYPES = Object.values(SESSION_TYPES)

export function toBuilderCourse(course) {
  return {
    id: String(course.courseId ?? course._id),
    code: course.code,
    name: course.name,
    creditHours: course.creditHours ?? null,
    type: course.courseType ? String(course.courseType).toUpperCase() : null,
    prerequisites: course.prerequisites ?? [],
    seasons: course.seasons ?? [],
    mandatory: Boolean(course.mandatory),
    mandatoryReason: course.mandatoryReason ?? null,
    reason: course.reason ?? null,
    bachelorProject: Boolean(course.bachelorProject),
  }
}

function toScheduleCourse(raw) {
  const course = toBuilderCourse(raw)
  const ref = { courseId: course.id, code: course.code, name: course.name }
  const components = Object.fromEntries(TYPES.filter((type) => type in (raw.components ?? {})).map((type) => [type, toComponentGroup(raw.components[type], ref, type)]))
  return { ...course, components }
}

export function toAdvisingSchedule(schedule) {
  if (!schedule) return null
  const courses = schedule.courses.map(toScheduleCourse)
  return {
    id: String(schedule._id ?? schedule.id),
    studentId: String(schedule.studentId),
    status: toStatus(schedule.status),
    version: schedule.version,
    term: schedule.term ? { id: String(schedule.term._id ?? schedule.term.id), name: schedule.term.name } : null,
    courses,
    sessions: courses.flatMap((course) => Object.values(course.components).flatMap((group) => group?.sessions ?? [])),
    credit: { bachelorHours: 0, ...schedule.credit },
    visibleToStudent: Boolean(schedule.visibleToStudent),
    updatedAt: schedule.updatedAt ?? null,
    updatedBy: schedule.updatedBy ?? null,
  }
}

const fromSchedule = (data) => toAdvisingSchedule(data.schedule)

// GET /advising-schedules?studentId=   (User id; the active term)
// Server:   { schedule | null }   null while nobody has started one (Not Started)
// Returns:  advisingSchedule | null
// Errors:   400 not an advising student; 403 not an Advisor or Coordinator; 404 no active term
export async function getAdvisingSchedule(studentId) {
  return fromSchedule(await mockOr(() => fake.getSchedule(studentId), () => apiClient.get('/advising-schedules', { params: { studentId } })))
}

// POST /advising-schedules   (req 62)
// Request:  { studentId }   the active term; mandatory courses are added first
// Server:   201 { schedule }
// Returns:  advisingSchedule
// Errors:   409 SCHEDULE_EXISTS
export async function createAdvisingSchedule(studentId) {
  return fromSchedule(await mockOr(() => fake.createSchedule(studentId), () => apiClient.post('/advising-schedules', { studentId })))
}

// GET /advising-schedules/:id/course-options   (reqs 63, 70; Mazen)
// Server:   { mandatory: [course + mandatoryReason], eligible: [course], excluded: [course + reason] }
//           course: { courseId, code, name, creditHours, courseType, prerequisites: [code], seasons }
//           eligible leaves out passed courses, unmet prerequisites and courses not offered this season;
//           excluded says why ('Needs MATH 301 passed', 'Not offered in Winter', 'Already passed')
// Returns:  { mandatory, eligible, excluded }, each [toBuilderCourse]
export async function getCourseOptions(scheduleId) {
  const data = await mockOr(() => fake.getCourseOptions(scheduleId), () => apiClient.get(`/advising-schedules/${scheduleId}/course-options`))
  return { mandatory: data.mandatory.map(toBuilderCourse), eligible: data.eligible.map(toBuilderCourse), excluded: data.excluded.map(toBuilderCourse) }
}

// PUT /advising-schedules/:id/courses   (reqs 71, 72, 74)
// Request:  { courseIds, expectedVersion }   the whole list; incomplete drafts may be saved
// Server:   { schedule }   groups of courses still in the list are kept
// Returns:  advisingSchedule
// Errors:   409 MANDATORY_REQUIRED (a mandatory course was left out), COURSE_NOT_ELIGIBLE,
//           CREDIT_LIMIT_EXCEEDED { selected, limit }, SCHEDULE_LOCKED (not a draft), VERSION_CONFLICT
export async function saveScheduleCourses(scheduleId, courseIds, expectedVersion) {
  return fromSchedule(await mockOr(() => fake.saveCourses(scheduleId, courseIds, expectedVersion), () => apiClient.put(`/advising-schedules/${scheduleId}/courses`, { courseIds, expectedVersion })))
}

// GET /advising-schedules/:id/courses/:courseId/slot-options   (req 75; Habiba)
// The course's groups with live seats, counted as GET /offerings/:id/schedule
// does (courseOfferingScheduleController.js), for Advisors and Coordinators.
// Server:   { LECTURE?: [group], TUTORIAL?: [group], LAB?: [group] }   group as in a schedule's components
// Returns:  { LECTURE?: [group], ... } as toComponentGroup
export async function getSlotOptions(scheduleId, course) {
  const data = await mockOr(() => fake.getSlotOptions(scheduleId, course.id), () => apiClient.get(`/advising-schedules/${scheduleId}/courses/${course.id}/slot-options`))
  const ref = { courseId: course.id, code: course.code, name: course.name }
  return Object.fromEntries(TYPES.filter((type) => data[type]).map((type) => [type, data[type].map((group) => toComponentGroup(group, ref, type))]))
}

// PUT /advising-schedules/:id/courses/:courseId/components/:type   (reqs 76, 77; Habiba)
// Assigns or changes one component's group. The seat is taken and the old
// one released in one step on the server.
// Request:  { groupId, expectedVersion }
// Server:   { schedule }
// Returns:  advisingSchedule
// Errors:   409 SEAT_TAKEN (refetch the options), SLOT_CLASH { clashWith: { courseId, code, type, day, slot } },
//           SCHEDULE_LOCKED, VERSION_CONFLICT
export async function assignSlot(scheduleId, courseId, type, groupId, expectedVersion) {
  return fromSchedule(await mockOr(() => fake.assignSlot(scheduleId, courseId, type, groupId, expectedVersion), () => apiClient.put(`/advising-schedules/${scheduleId}/courses/${courseId}/components/${type}`, { groupId, expectedVersion })))
}

// DELETE /advising-schedules/:id/courses/:courseId/components/:type?expectedVersion=   (req 78; Habiba)
// Server:   { schedule }   the seat is released
// Returns:  advisingSchedule
// Errors:   409 SCHEDULE_LOCKED, VERSION_CONFLICT
export async function removeSlot(scheduleId, courseId, type, expectedVersion) {
  return fromSchedule(await mockOr(() => fake.removeSlot(scheduleId, courseId, type, expectedVersion), () => apiClient.delete(`/advising-schedules/${scheduleId}/courses/${courseId}/components/${type}`, { params: { expectedVersion } })))
}

// GET /advising-schedules/:id/validation   (req 79)
// Server:   { issues: [{ type (VALIDATION_ISSUE_TYPES), severity ('BLOCKING' | 'WARNING'), courseId | null, message }],
//             complete,    every mandatory course in and every component picked
//             blocking }   any BLOCKING issue
// Returns:  the same, courseId as a string
export async function getScheduleValidation(scheduleId) {
  const data = await mockOr(() => fake.getValidation(scheduleId), () => apiClient.get(`/advising-schedules/${scheduleId}/validation`))
  return { ...data, issues: data.issues.map((issue) => ({ ...issue, type: toStatus(issue.type), severity: toStatus(issue.severity), courseId: issue.courseId == null ? null : String(issue.courseId) })) }
}

// POST /advising-schedules/:id/ready   (req 80)
// Draft -> Ready for Student Review; the student can see it from now on.
// Server:   { schedule }
// Returns:  advisingSchedule
// Errors:   409 VALIDATION_BLOCKED { issues }, SCHEDULE_LOCKED
export async function markScheduleReady(scheduleId) {
  return fromSchedule(await mockOr(() => fake.markReady(scheduleId), () => apiClient.post(`/advising-schedules/${scheduleId}/ready`)))
}

// POST /advising-schedules/:id/process   (req 81)
// Server:   { schedule }   status PROCESSED
// Returns:  advisingSchedule
// Errors:   409 PROCESS_BLOCKED { blockers: [{ type (PROCESS_BLOCKERS), message, link }] }
//           read them from error.details.blockers; 409 NOT_READY
export async function processSchedule(scheduleId) {
  return fromSchedule(await mockOr(() => fake.processSchedule(scheduleId), () => apiClient.post(`/advising-schedules/${scheduleId}/process`)))
}

// POST /advising-schedules/:id/reopen   (req 82)
// Back to Draft, hidden from the student, with the reason kept in the
// activity history.
// Request:  { reason }   at least 10 characters
// Server:   { schedule }
// Returns:  advisingSchedule
// Errors:   400 REASON_REQUIRED (fieldErrors.reason); 409 ALREADY_DRAFT
export async function reopenSchedule(scheduleId, reason) {
  return fromSchedule(await mockOr(() => fake.reopenSchedule(scheduleId, reason), () => apiClient.post(`/advising-schedules/${scheduleId}/reopen`, { reason })))
}

// GET /advising-schedules/:id/bachelor-project   (req 60; Mazen)
// Server:   { eligible, missing: [text], seasons: ['WINTER', 'SPRING'], coreCourses: [course], humaCourses: [course],
//             current: { season, coreCourseIds, humaCourseIds } | null }
//           humaCourses are German, Seminar, Introduction to Management and Project Management
// Returns:  the same, courses as toBuilderCourse
export async function getBachelorProjectOptions(scheduleId) {
  const data = await mockOr(() => fake.getBachelorOptions(scheduleId), () => apiClient.get(`/advising-schedules/${scheduleId}/bachelor-project`))
  return { ...data, coreCourses: data.coreCourses.map(toBuilderCourse), humaCourses: data.humaCourses.map(toBuilderCourse) }
}

// POST /advising-schedules/:id/bachelor-project   (req 60; Mazen)
// Adds the project and up to 2 core and 2 humanities courses, all counted as
// extra hours; sending it again replaces the earlier choice.
// Request:  { season ('WINTER' | 'SPRING'), coreCourseIds (at most 2), humaCourseIds (at most 2), expectedVersion }
// Server:   { schedule }
// Returns:  advisingSchedule
// Errors:   409 NOT_ELIGIBLE; 400 with fieldErrors.season / coreCourseIds / humaCourseIds; 409 VERSION_CONFLICT
export async function setBachelorProject(scheduleId, choice, expectedVersion) {
  return fromSchedule(await mockOr(() => fake.setBachelorProject(scheduleId, choice, expectedVersion), () => apiClient.post(`/advising-schedules/${scheduleId}/bachelor-project`, { ...choice, expectedVersion })))
}

import { ROLES } from '../utils/roles.js'
import { ACCOUNT_STATUS, PUBLICATION_STATUS, TEMPLATE_STATUS, TERM_SEASONS } from '../utils/statuses.js'
import * as duplicationFake from '../mocks/offeringDuplication.js'
import apiClient, { ApiError, mockOr } from './apiClient.js'
import { toRole } from './authService.js'
import { toScheduleSession } from '../utils/scheduleAdapters.js'

// Contract status for every function in this file except duplicateOfferings: agreed with Belal, from his
// handoff of 8 Oct 2026, read from server/controllers/courseOfferingController.js.
// The term shape is Belal's too, from 6 Oct 2026 (see termService.js). Every
// function calls the server; the functions turn the server's shape into the one
// the pages use, and back. The offering endpoints are for administrators only,
// except the list, which coordinators read for the schedule templates.
//
// An offering is a course in a term with its instructor roster and nothing
// else: days, rooms and groups belong to the generated schedule templates
// (templateService.js).

const TEACHING_ROLES = [ROLES.STAFF, ROLES.ADVISOR, ROLES.COORDINATOR]

export const TERM_DATE_FIELDS = ['termStart', 'termEnd', 'teachingStart', 'teachingEnd', 'advisingStart', 'advisingEnd', 'scheduleSwapStart', 'scheduleSwapEnd']

// The active term is the one an administrator switched on (isActive); the
// server allows one at most, and none is possible.
export function toTerm(term) {
  // "Summer Round 1 2027": one of TERM_SEASONS, then the year.
  const [, label = '', year = ''] = /^(.*) (\d{4})$/.exec(term.name) ?? []
  return {
    id: term._id,
    name: term.name,
    season: TERM_SEASONS.find((item) => item.label === label)?.value ?? '',
    year,
    active: Boolean(term.isActive),
    ...Object.fromEntries(TERM_DATE_FIELDS.map((field) => [field, term[field] ?? null])),
  }
}

// Newest term first; by name when the dates are equal or missing.
export const byNewestTerm = (a, b) => new Date(b.termStart) - new Date(a.termStart) || a.name.localeCompare(b.name)

// The offering as the pages use it, from the server's { ...offering, warnings }.
//   id, termId, termName,
//   course: { id, code, name, lectureHours, tutorialHours, labHours },
//   instructors: [{ userId, name, email, type (INSTRUCTOR_TYPES) }],   one entry per account
//                                                                     and category
//   status: 'PUBLISHED' | 'UNPUBLISHED',
//   warnings: [text]   what the server says is wrong with its course or term
function toOffering({ warnings = [], ...offering }) {
  return {
    id: offering._id,
    termId: offering.term?._id ?? null,
    termName: offering.term?.name ?? '',
    course: {
      id: offering.course?._id ?? null,
      type: offering.course?.courseType?.trim().toUpperCase() ?? '',
      majorIds: offering.course?.majors ?? [],
      code: offering.course?.code ?? 'Unknown course',
      name: offering.course?.name ?? '',
      lectureHours: offering.course?.lectureHours ?? 0,
      tutorialHours: offering.course?.tutorialHours ?? 0,
      labHours: offering.course?.labHours ?? 0,
    },
    electiveBlock: offering.electiveBlock ?? null,
    instructors: offering.instructors.map((instructor) => ({
      userId: instructor.userId ?? null,
      name: instructor.name,
      email: instructor.email ?? '',
      type: instructor.instructorType,
    })),
    status: offering.publicationStatus === 'published' ? PUBLICATION_STATUS.PUBLISHED : PUBLICATION_STATUS.UNPUBLISHED,
    warnings,
  }
}

// Roster entries as the server takes them: the account and its category.
const toServerInstructors = (instructors) => instructors.map((instructor) => ({ userId: instructor.userId, instructorType: instructor.type }))

// GET /terms   (every signed-in role)
// Server:   { terms: [{ _id, name ('Winter 2026'), termStart, termEnd, teachingStart, teachingEnd, advisingStart,
//             advisingEnd, scheduleSwapStart, scheduleSwapEnd, isActive, isArchived }] }, archived terms left out
// Returns:  { terms: [{ id, name, season ('SUMMER_ROUND_1'), year, active, ...the eight dates }] }, newest first
export async function getTerms() {
  const { data } = await apiClient.get('/terms')
  return { terms: data.terms.map(toTerm).sort(byNewestTerm) }
}

// GET /offerings?termId=   (Administrator and Coordinator)
// Every offering of one academic term (reqs 23, 27).
// Server:   { offerings: [{ _id, course: { _id, code, name, lectureHours, tutorialHours, labHours }, term: { _id, name },
//             instructors: [{ userId, name, email, instructorType }], publicationStatus ('draft' | 'published'),
//             season, academicYear, timezone, warnings }] }, by course code
// Returns:  { offerings: [offering] } in the shape described at toOffering
// Errors:   404 the term doesn't exist
export async function getOfferings(termId) {
  const { data } = await apiClient.get('/offerings', { params: { termId } })
  return { offerings: data.offerings.map(toOffering) }
}

const fromResponse = (data) => toOffering({ ...data.offering, warnings: data.warnings })

// PATCH /offerings/:id/publication   (Administrator only)
// Request:  { status: 'PUBLISHED' | 'UNPUBLISHED' }
// Server:   { offering, warnings }
// Returns:  the offering
// Errors:   409 publishing is refused once lecture schedules exist for a major
//           and semester the course is recommended for (every offering must be
//           published before schedules are generated); 409 unpublishing is
//           refused while a generated schedule uses it. The message says why.
export async function setOfferingPublication(id, status) {
  const { data } = await apiClient.patch(`/offerings/${id}/publication`, { status })
  return fromResponse(data)
}

// The server answers with one message. These rules attach it to the form
// field it is about, so it shows next to that field.
const FIELD_RULES = [
  [/already exists for this course and term/i, 'courseId', 'This course is already offered in this term. Open that offering to change it.'],
  [/teaching major|must match an active|duplicate instructor|is ambiguous/i, 'instructors', null],
]

function withFieldErrors(error) {
  const rule = FIELD_RULES.find(([pattern]) => pattern.test(error.message))
  if (!rule) return error
  const [, field, text] = rule
  const message = text ?? `${error.message}.`
  return new ApiError({ message, status: error.status, fieldErrors: { [field]: message }, cause: error })
}

async function send(request) {
  try {
    return await request()
  } catch (error) {
    throw withFieldErrors(error)
  }
}

// GET /users   (Administrator only)
// The accounts that can teach: active staff, advisors and coordinators. The
// list carries no teaching major, so an account whose teaching major is not
// one of the course's majors is refused by the server when the offering is saved.
// Server:   [{ id, fullName, email, role (lower case), studentId, accountStatus }]
// Returns:  [{ id, fullName, email, role (ROLES) }], by full name
export async function getInstructorAccounts() {
  const { data } = await apiClient.get('/users')
  return data
    .map((user) => ({ id: String(user.id), fullName: user.fullName, email: user.email, role: toRole(user.role), accountStatus: user.accountStatus }))
    .filter((user) => TEACHING_ROLES.includes(user.role) && user.accountStatus === ACCOUNT_STATUS.ACTIVE)
}

// GET /offerings/:id
// One offering with its course, term and instructor roster (req 23).
// Server:   { offering, warnings }
// Returns:  the offering
// Errors:   404
export async function getOffering(id) {
  const { data } = await apiClient.get(`/offerings/${id}`)
  return fromResponse(data)
}

// GET /offerings/:id/schedule (Administrator). Generated options, draft and
// published, with rooms, instructors and live assignment counts. Read-only.
// Server: { offeringId, term, timezone, slots, sessions: [..., maximumCapacity,
//           assignedStudentCount, remainingCapacity, publicationStatus] }
export async function getOfferingSchedule(id) {
  const { data } = await apiClient.get(`/offerings/${id}/schedule`)
  return { ...data, sessions: data.sessions.map((session) => ({
    ...toScheduleSession(session, session),
    publicationStatus: session.publicationStatus === 'published' ? TEMPLATE_STATUS.PUBLISHED : TEMPLATE_STATUS.DRAFT,
  })) }
}

// POST /offerings
// Creates an offering of a catalogue course in a term (req 22). It starts unpublished.
// Takes:    { termId, courseId, instructors: [{ userId, type }] }
// Request:  { termId, courseId, instructors: [{ userId, instructorType ('Lecturer' | 'TA Tutorial' | 'TA Lab') }] }
// Server:   201 { offering, warnings }
// Returns:  the offering
// Errors:   409 the course is already offered in that term (fieldErrors.courseId);
//           400 an instructor is not an active staff, advisor or coordinator
//           account, has no teaching major among the course's majors, or is
//           listed twice in one category (fieldErrors.instructors)
export async function createOffering({ termId, courseId, instructors, electiveBlock }) {
  const { data } = await send(() => apiClient.post('/offerings', { termId, courseId, instructors: toServerInstructors(instructors), ...(electiveBlock ? { electiveBlock: Number(electiveBlock) } : {}) }))
  return fromResponse(data)
}

// PATCH /offerings/:id
// Replaces the instructor roster; nothing else of an offering can change (req 25).
// Takes:    the offering id, and { instructors: [{ userId, type }] }
// Request:  { instructors: [{ userId, instructorType }] }
// Returns:  the offering
// Errors:   409 the offering is published, or a generated schedule uses it;
//           400 as createOffering (fieldErrors.instructors)
export async function updateOffering(id, { instructors, electiveBlock }) {
  const { data } = await send(() => apiClient.patch(`/offerings/${id}`, { instructors: toServerInstructors(instructors), ...(electiveBlock ? { electiveBlock: Number(electiveBlock) } : {}) }))
  return fromResponse(data)
}

// DELETE /offerings/:id
// Server:   204
// Errors:   409 the offering is published, or a schedule uses it (req 26)
export async function deleteOffering(id) {
  await apiClient.delete(`/offerings/${id}`)
  return null
}

// POST /offerings/duplicate   (Administrator; req 24)
// Contract status: PROPOSED with Habiba, not agreed (everything else in this
// file is agreed with Belal). Answers from mocks/offeringDuplication.js while
// VITE_USE_MOCKS=true.
// Copies every offering of a past term into an existing term as unpublished
// drafts: the course, instructors and eligibility only. An offering the
// target already has is skipped, never overwritten. No students, counts,
// requests or history are copied.
// Request:  { sourceAcademicYear ('2025', the year in the term name), sourceSeason (TERM_SEASONS value), targetTermId }
// Server:   { created: [{ offeringId, code }], skipped: [{ code, reason }],
//             conflicts: [{ offeringId, code, kind ('ROOM' | 'INSTRUCTOR'), message }] }
// Returns:  the same, offeringId as a string
// Errors:   400 SOURCE_REQUIRED / TARGET_REQUIRED (fieldErrors.sourceSeason / targetTermId); 404 SOURCE_NOT_FOUND
export async function duplicateOfferings({ sourceAcademicYear, sourceSeason, targetTermId }) {
  const body = { sourceAcademicYear: String(sourceAcademicYear), sourceSeason, targetTermId }
  const data = await mockOr(() => duplicationFake.duplicate(body), () => apiClient.post('/offerings/duplicate', body))
  return {
    created: data.created.map((item) => ({ ...item, offeringId: String(item.offeringId) })),
    skipped: data.skipped,
    conflicts: data.conflicts.map((item) => ({ ...item, offeringId: item.offeringId == null ? null : String(item.offeringId) })),
  }
}

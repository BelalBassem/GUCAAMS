import { majorCode } from '../utils/formatters.js'
import { PUBLICATION_STATUS, TERM_SEASONS } from '../utils/statuses.js'
import { WEEK_PATTERNS, dayKey, dayLabel } from '../utils/timetable.js'
import apiClient, { ApiError } from './apiClient.js'

// Contract status for every function in this file: agreed with Mazen, read
// from server/controllers. The term shape is Belal's, from his handoff of
// 6 Oct 2026 (see termService.js). Every function calls the server; the
// functions turn the server's shape into the one the pages use, and back.
// All offering endpoints are for administrators only.

const TYPE_PREFIX = { LECTURE: 'L', TUTORIAL: 'T', LAB: 'P' }

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1)

const emailsByName = (instructors) => Object.fromEntries(instructors.filter((instructor) => instructor.email).map((instructor) => [instructor.name, instructor.email]))

// Instructors as the server takes them; a known email goes back with its name.
const toServerInstructors = (names, emails = {}) => names.map((name) => (emails[name] ? { name, email: emails[name] } : { name }))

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

// The offering as the pages use it, from the server's
// { ...offering, warnings, teachingIssues }.
//   id, termId,
//   course: { id, code, name, lectureHours, tutorialHours, labHours },
//   eligibleGroups: [{ majorId, major (programme code, 'CSEN'), majorName, semester }],
//   instructors: [fullName],
//   instructorEmails: { fullName: email },   kept so an edit doesn't drop them
//   status: 'PUBLISHED' | 'UNPUBLISHED',
//   publishBlockedReason,   why it can't be published yet, or null
//   slots: [{ id, type ('LECTURE' | 'TUTORIAL' | 'LAB'), group ('T7'), number, capacity, assigned,
//             instructors: [fullName], instructorEmails: { fullName: email },
//             meetings: [{ id, day ('SAT'), slot (1-5, or null for a meeting saved before slots existed),
//                          weekPattern ('EVERY_WEEK' | 'ODD_WEEKS' | 'EVEN_WEEKS'), startTime ('08:15'), endTime, room }] }],
// One slot is one lecture, tutorial or lab group; it meets once or more a week.
function toOffering({ warnings = [], teachingIssues = [], ...offering }) {
  const issues = [...warnings, ...teachingIssues]
  return {
    id: offering._id,
    termId: offering.term?._id ?? null,
    course: {
      id: offering.course?._id ?? null,
      code: offering.course?.code ?? 'Unknown course',
      name: offering.course?.name ?? '',
      lectureHours: offering.course?.lectureHours ?? 0,
      tutorialHours: offering.course?.tutorialHours ?? 0,
      labHours: offering.course?.labHours ?? 0,
    },
    eligibleGroups: offering.eligibleGroups.map((entry) => ({
      majorId: entry.major._id,
      major: majorCode(entry.major.name),
      majorName: entry.major.name,
      semester: entry.semester,
    })),
    instructors: offering.instructors.map((instructor) => instructor.name),
    instructorEmails: emailsByName(offering.instructors),
    status: offering.publicationStatus === 'published' ? PUBLICATION_STATUS.PUBLISHED : PUBLICATION_STATUS.UNPUBLISHED,
    publishBlockedReason: issues.length ? `${lowerFirst(issues[0]).replace(/\.$/, '')}${issues.length > 1 ? `, and ${issues.length - 1} more` : ''}` : null,
    slots: offering.groups.map((group) => {
      const type = group.type.toUpperCase()
      return {
        id: group._id,
        type,
        group: `${TYPE_PREFIX[type]}${group.groupNumber}`,
        number: group.groupNumber,
        capacity: group.maximumCapacity,
        assigned: group.assignedStudentCount,
        instructors: (group.instructors ?? []).map((instructor) => instructor.name),
        instructorEmails: emailsByName(group.instructors ?? []),
        meetings: group.meetings.map((meeting) => ({
          id: meeting._id,
          day: dayKey(meeting.day),
          slot: meeting.slot ?? null,
          weekPattern: meeting.weekPattern ?? WEEK_PATTERNS.EVERY_WEEK,
          startTime: meeting.startTime,
          endTime: meeting.endTime,
          room: meeting.room,
        })),
      }
    }),
  }
}

// GET /terms   (every signed-in role)
// Server:   { terms: [{ _id, name ('Winter 2026'), termStart, termEnd, teachingStart, teachingEnd, advisingStart,
//             advisingEnd, scheduleSwapStart, scheduleSwapEnd, isActive, isArchived }] }, archived terms left out
// Returns:  { terms: [{ id, name, season ('SUMMER_ROUND_1'), year, active, ...the eight dates }] }, newest first
export async function getTerms() {
  const { data } = await apiClient.get('/terms')
  return { terms: data.terms.map(toTerm).sort(byNewestTerm) }
}

// GET /offerings?termId=   (Administrator only)
// Every offering of one academic term (reqs 23, 27).
// Server:   { offerings: [{ _id, course, term, instructors: [{ name, email }], eligibleGroups: [{ major: { _id, name }, semester }],
//             publicationStatus ('draft' | 'published'), groups: [{ _id, type, groupNumber, maximumCapacity,
//             assignedStudentCount, remainingCapacity, meetings }], warnings, teachingIssues }] }
// Returns:  { offerings: [offering] } in the shape described at toOffering
// Errors:   404 the term doesn't exist
export async function getOfferings(termId) {
  const { data } = await apiClient.get('/offerings', { params: { termId } })
  return { offerings: data.offerings.map(toOffering) }
}

// PATCH /offerings/:id/publication   (Administrator only)
// Request:  { status: 'PUBLISHED' | 'UNPUBLISHED' }
// Server:   { offering, warnings, teachingIssues }
// Returns:  the offering
// Errors:   409 it is not ready to publish (incomplete teaching hours, or a room
//           or instructor double booked in the term); 409 unpublishing is
//           refused while students, schedules or templates use it. The message says why.
export async function setOfferingPublication(id, status) {
  const { data } = await apiClient.patch(`/offerings/${id}/publication`, { status })
  return fromResponse(data)
}

const fromResponse = (data) => toOffering({ ...data.offering, warnings: data.warnings, teachingIssues: data.teachingIssues })

// A meeting as the server takes it: a day, one of the five teaching slots,
// the weeks it is held in and a room.
const toServerMeeting = (meeting) => ({ day: dayLabel(meeting.day), slot: meeting.slot, weekPattern: meeting.weekPattern, room: meeting.room })

const toServerGroup = (group) => ({
  type: group.type.toLowerCase(),
  groupNumber: group.number,
  maximumCapacity: group.capacity,
  instructors: toServerInstructors(group.instructors, group.instructorEmails),
  meetings: group.meetings.map(toServerMeeting),
})

// The server answers with one message. These rules attach it to the form
// field it is about, so it shows next to that field.
const FIELD_RULES = [
  [/room is double booked/i, 'room', 'That room is already booked at this day and time by another group in this term. Pick another room or time.'],
  [/group numbers must be unique/i, 'group', 'Another group of this type already has that number. Use another group number.'],
  [/capacity cannot be below/i, 'capacity', "Capacity can't be lower than the number of students already assigned to this group."],
  [/already exists for this course and term/i, 'courseId', 'This course is already offered in this term. Open that offering to change it.'],
]

function withFieldErrors(error) {
  const rule = FIELD_RULES.find(([pattern]) => pattern.test(error.message))
  if (!rule) return error
  const [, field, message] = rule
  return new ApiError({ message, status: error.status, fieldErrors: { [field]: message }, cause: error })
}

async function send(request) {
  try {
    return await request()
  } catch (error) {
    throw withFieldErrors(error)
  }
}

// GET /offerings/:id
// One offering with all of its details and groups (req 23).
// Server:   { offering, warnings, teachingIssues }
// Returns:  the offering
// Errors:   404
export async function getOffering(id) {
  const { data } = await apiClient.get(`/offerings/${id}`)
  return fromResponse(data)
}

// POST /offerings
// Creates an offering of a catalogue course in a term, with or without its
// groups (req 22). It starts unpublished.
// Takes:    { termId, courseId, instructors: [fullName], eligibleGroups: [{ majorId, semester }],
//             groups: [{ type, number, capacity, instructors: [fullName], meetings: [{ day, slot, weekPattern, room }] }] }
// Request:  { termId, courseId, instructors: [{ name }], eligibleGroups: [{ major, semester }],
//             groups: [{ type ('lecture'), groupNumber, maximumCapacity, instructors: [{ name }],
//                        meetings: [{ day ('Saturday'), slot (1-5), weekPattern, room }] }] }
// Server:   201 { offering, warnings, teachingIssues }
// Returns:  the offering
// Errors:   409 the course is already offered in that term (fieldErrors.courseId);
//           409 a room or instructor is double booked with a published offering;
//           400 an eligible major is not one of the course's
export async function createOffering({ termId, courseId, instructors, eligibleGroups, groups }) {
  const { data } = await send(() =>
    apiClient.post('/offerings', {
      termId,
      courseId,
      instructors: toServerInstructors(instructors),
      eligibleGroups: eligibleGroups.map((group) => ({ major: group.majorId, semester: group.semester })),
      groups: groups.map(toServerGroup),
    }),
  )
  return fromResponse(data)
}

// PATCH /offerings/:id
// Takes:    the offering as loaded, and { instructors: [fullName], eligibleGroups: [{ majorId, semester }] }
// Request:  { instructors: [{ name, email? }], eligibleGroups: [{ major, semester }] }
// Returns:  the offering
// Errors:   409 the offering is published or has assigned students (only a
//           draft with no students can be changed); 400 an eligible major is
//           not one of the course's
export async function updateOffering(offering, { instructors, eligibleGroups }) {
  const { data } = await send(() =>
    apiClient.patch(`/offerings/${offering.id}`, {
      instructors: toServerInstructors(instructors, offering.instructorEmails),
      eligibleGroups: eligibleGroups.map((group) => ({ major: group.majorId, semester: group.semester })),
    }),
  )
  return fromResponse(data)
}

// DELETE /offerings/:id
// Server:   204
// Errors:   409 the offering is published, or has assigned students (req 26)
export async function deleteOffering(id) {
  await apiClient.delete(`/offerings/${id}`)
  return null
}

// POST /offerings/:id/groups
// Adds a lecture, tutorial or lab group with its meetings (req 22).
// Takes:    { type, number, capacity, instructors, meetings } as in createOffering
// Server:   201 { offering, warnings, teachingIssues }
// Returns:  the offering
// Errors:   409 a room or instructor is double booked (fieldErrors.room for the
//           room); 400 the group number is taken (fieldErrors.group);
//           409 the offering is published or has assigned students
export async function createSlot(offeringId, group) {
  const { data } = await send(() => apiClient.post(`/offerings/${offeringId}/groups`, toServerGroup(group)))
  return fromResponse(data)
}

const sameMeeting = (a, b) => a.day === b.day && a.slot === b.slot && a.weekPattern === b.weekPattern && a.room === b.room
const sameList = (a, b) => a.length === b.length && a.every((item, index) => item === b[index])

// Saves one group (req 25) in as many requests as it has changes:
//   DELETE /offerings/:id/groups/:groupId/meetings/:meetingId   a meeting that was removed
//   PATCH  /offerings/:id/groups/:groupId/meetings/:meetingId   { day, slot, weekPattern, room }
//   POST   /offerings/:id/groups/:groupId/meetings              a meeting that was added
//   PATCH  /offerings/:id/groups/:groupId                       { groupNumber, maximumCapacity, instructors }, changed fields only
// Takes:    the slot as loaded, and { number, capacity, instructors, meetings: [{ id (null when new), day, slot, weekPattern, room }] }
// Returns:  the offering
// Errors:   409 the room or an instructor is double booked (fieldErrors.room for
//           the room); 400 the group number is taken (fieldErrors.group);
//           409 capacity below the assigned-student count (fieldErrors.capacity);
//           409 the offering is published or has assigned students. Then only
//           the capacity may change, and it must be the only field sent.
// When a later request fails, the earlier ones stay saved; reload the offering.
export async function updateSlot(offeringId, slot, { number, capacity, instructors, meetings }) {
  const base = `/offerings/${offeringId}/groups/${slot.id}`
  let data = null
  const run = async (request) => {
    ;({ data } = await send(request))
  }
  for (const before of slot.meetings) {
    if (!meetings.some((meeting) => meeting.id === before.id)) await run(() => apiClient.delete(`${base}/meetings/${before.id}`))
  }
  for (const meeting of meetings) {
    const before = slot.meetings.find((item) => item.id === meeting.id)
    if (before && !sameMeeting(before, meeting)) await run(() => apiClient.patch(`${base}/meetings/${meeting.id}`, toServerMeeting(meeting)))
    if (!before) await run(() => apiClient.post(`${base}/meetings`, toServerMeeting(meeting)))
  }
  const patch = {}
  if (number !== slot.number) patch.groupNumber = number
  if (capacity !== slot.capacity) patch.maximumCapacity = capacity
  if (!sameList(instructors, slot.instructors)) patch.instructors = toServerInstructors(instructors, slot.instructorEmails)
  if (Object.keys(patch).length) await run(() => apiClient.patch(base, patch))
  return data ? fromResponse(data) : getOffering(offeringId)
}

// DELETE /offerings/:id/groups/:groupId
// Removes a lecture, tutorial or lab group with its meetings (req 26).
// Server:   { offering, warnings, teachingIssues }
// Returns:  the offering
// Errors:   409 the offering is published, or has assigned students
export async function deleteSlot(offeringId, slotId) {
  const { data } = await apiClient.delete(`/offerings/${offeringId}/groups/${slotId}`)
  return fromResponse(data)
}

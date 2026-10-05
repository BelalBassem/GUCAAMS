import { majorCode } from '../utils/formatters.js'
import { PUBLICATION_STATUS } from '../utils/statuses.js'
import { dayKey, dayLabel, slotAt, slotTimes } from '../utils/timetable.js'
import apiClient, { ApiError } from './apiClient.js'

// Contract status for every function in this file: agreed with Mazen (terms:
// Belal), read from server/controllers. Every function calls the server; the
// functions turn the server's shape into the one the pages use, and back.
// All offering endpoints are for administrators only.

const TYPE_PREFIX = { LECTURE: 'L', TUTORIAL: 'T', LAB: 'P' }

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1)

// A term counts as active from the first day of its earliest window to the
// last day of its latest one. The server stores the windows, not a flag.
function toTerm(term) {
  const starts = [term.registrationStart, term.advisingStart, term.scheduleSwapStart].map((date) => new Date(date).getTime())
  const ends = [term.registrationEnd, term.advisingEnd, term.scheduleSwapEnd].map((date) => new Date(date).getTime())
  const now = Date.now()
  return {
    id: term._id,
    name: term.name,
    active: now >= Math.min(...starts) && now <= Math.max(...ends),
    registrationStart: term.registrationStart,
    registrationEnd: term.registrationEnd,
    advisingStart: term.advisingStart,
    advisingEnd: term.advisingEnd,
    scheduleSwapStart: term.scheduleSwapStart,
    scheduleSwapEnd: term.scheduleSwapEnd,
  }
}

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
//             meetings: [{ id, day ('SAT'), slot (1-5, or null when the times are not a teaching slot),
//                          startTime ('08:15'), endTime, room }] }],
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
    instructorEmails: Object.fromEntries(offering.instructors.filter((instructor) => instructor.email).map((instructor) => [instructor.name, instructor.email])),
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
        meetings: group.meetings.map((meeting) => ({
          id: meeting._id,
          day: dayKey(meeting.day),
          slot: slotAt(meeting.startTime, meeting.endTime),
          startTime: meeting.startTime,
          endTime: meeting.endTime,
          room: meeting.room,
        })),
      }
    }),
  }
}

// GET /terms   (Administrator only)
// Server:   { terms: [{ _id, name ('Winter 2026'), registrationStart, registrationEnd, advisingStart,
//             advisingEnd, scheduleSwapStart, scheduleSwapEnd, isArchived }] }, archived terms left out
// Returns:  { terms: [{ id, name, active, ...the six dates }] }, newest first
export async function getTerms() {
  const { data } = await apiClient.get('/terms')
  const terms = data.terms.map(toTerm).sort((a, b) => new Date(b.registrationStart) - new Date(a.registrationStart) || a.name.localeCompare(b.name))
  return { terms }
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

// A meeting as the server takes it. A meeting left on times that are not a
// teaching slot keeps those times.
function toServerMeeting(meeting) {
  const times = slotTimes(meeting.slot)
  return {
    day: dayLabel(meeting.day),
    startTime: times?.start ?? meeting.startTime,
    endTime: times?.end ?? meeting.endTime,
    room: meeting.room,
  }
}

// The server answers with one message. These rules attach it to the form
// field it is about, so it shows next to that field.
const FIELD_RULES = [
  [/room is double booked/i, 'room', 'That room is already booked at this day and time by another group in this term. Pick another room or time.'],
  [/group numbers must be unique/i, 'group', 'Another group of this type already has that number. Use another group number.'],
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
// Creates an offering of a catalogue course in a term, together with its
// groups (req 22). It starts unpublished.
// Takes:    { termId, courseId, instructors: [fullName], eligibleGroups: [{ majorId, semester }],
//             groups: [{ type, number, capacity, meetings: [{ day, slot, room }] }] }
// Request:  { termId, courseId, instructors: [{ name }], eligibleGroups: [{ major, semester }],
//             groups: [{ type ('lecture'), groupNumber, maximumCapacity, meetings: [{ day ('Saturday'), startTime, endTime, room }] }] }
// Server:   201 { offering, warnings }
// Returns:  the offering
// Errors:   409 the course is already offered in that term (fieldErrors.courseId);
//           400 a group's meetings don't add up to the course's weekly hours, a
//           component has no group, or an eligible major is not one of the course's
export async function createOffering({ termId, courseId, instructors, eligibleGroups, groups }) {
  const { data } = await send(() =>
    apiClient.post('/offerings', {
      termId,
      courseId,
      instructors: instructors.map((name) => ({ name })),
      eligibleGroups: eligibleGroups.map((group) => ({ major: group.majorId, semester: group.semester })),
      groups: groups.map((group) => ({
        type: group.type.toLowerCase(),
        groupNumber: group.number,
        maximumCapacity: group.capacity,
        meetings: group.meetings.map(toServerMeeting),
      })),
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
      instructors: instructors.map((name) => (offering.instructorEmails[name] ? { name, email: offering.instructorEmails[name] } : { name })),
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

// PATCH /offerings/:id/groups/:groupId/meetings/:meetingId   { day, startTime, endTime, room }
// PATCH /offerings/:id/groups/:groupId                       { groupNumber, maximumCapacity }
// Saves one group (req 25): a request for each meeting that changed, then one
// for the group's number and capacity if they changed.
// Takes:    the slot as loaded, and { number, capacity, meetings: [{ id, day, slot, room }] }
// Returns:  the offering
// Errors:   409 the room or an instructor is double booked (fieldErrors.room for
//           the room); 400 the group number is taken (fieldErrors.group);
//           409 the offering is published or has assigned students.
// When a later request fails, the earlier ones stay saved; reload the offering.
export async function updateSlot(offeringId, slot, { number, capacity, meetings }) {
  const base = `/offerings/${offeringId}/groups/${slot.id}`
  let data = null
  for (const meeting of meetings) {
    const before = slot.meetings.find((item) => item.id === meeting.id)
    const next = toServerMeeting({ ...before, ...meeting })
    const current = toServerMeeting(before)
    if (Object.keys(next).every((key) => next[key] === current[key])) continue
    ;({ data } = await send(() => apiClient.patch(`${base}/meetings/${meeting.id}`, next)))
  }
  if (number !== slot.number || capacity !== slot.capacity) {
    ;({ data } = await send(() => apiClient.patch(base, { groupNumber: number, maximumCapacity: capacity })))
  }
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

// Not available yet: adding a group to an offering that already exists. The
// server has no endpoint for it (BACKEND_QUESTIONS.txt 2.2).

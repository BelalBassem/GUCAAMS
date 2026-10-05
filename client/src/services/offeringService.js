import { MOCK_COURSES } from '../mocks/courses.js'
import { MOCK_OFFERINGS } from '../mocks/offerings.js'
import { majorCode } from '../utils/formatters.js'
import { PUBLICATION_STATUS } from '../utils/statuses.js'
import { SESSION_TYPE_LABELS, dayLabel } from '../utils/timetable.js'
import apiClient, { USE_MOCKS, mockError, mockResponse } from './apiClient.js'

// Contract status: getTerms, getOfferings and setOfferingPublication are
// integrated and agreed (read from server/controllers); they always call the
// server. Everything below "Not integrated yet" is still proposed (Mazen) and
// answers from fixtures while VITE_USE_MOCKS is on.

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
//   status: 'PUBLISHED' | 'UNPUBLISHED',
//   publishBlockedReason,   why it can't be published yet, or null
//   slots: [{ id, type ('LECTURE' | 'TUTORIAL' | 'LAB'), group ('T7'), number, capacity, assigned,
//             meetings: [{ id, day ('Monday'), startTime ('08:00'), endTime, room }] }],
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
        meetings: group.meetings.map((meeting) => ({ id: meeting._id, day: meeting.day, startTime: meeting.startTime, endTime: meeting.endTime, room: meeting.room })),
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
  return toOffering({ ...data.offering, warnings: data.warnings, teachingIssues: data.teachingIssues })
}

// ---- Not integrated yet. The server's offering is built from groups with
// meetings at free start and end times, and is created together with its
// groups; these functions and the Add offering and Offering pages still use
// the earlier one-slot-per-row shape.

// Mock mode keeps offerings in memory, so changes survive moving between pages
// (not a browser refresh).
const mockStore = structuredClone(MOCK_OFFERINGS)

// The schedule-template mocks build on the same offerings.
export const mockOfferingStore = mockStore

// POST /offerings
// Creates an offering of a catalogue course in a term (req 22). It starts
// unpublished and without slots; they are added on the offering's page.
// Request:  { termId, courseCode, instructors: [fullName], eligibleGroups: [{ major, semester }] }
// Response: the offering
// Errors:   409 the course is already offered in that term (fieldErrors.courseCode);
//           400 with fieldErrors
export async function createOffering({ termId, courseCode, instructors, eligibleGroups }) {
  if (USE_MOCKS) {
    if (mockStore.some((offering) => offering.termId === termId && offering.course.code === courseCode)) {
      const message = `${courseCode} is already offered in this term. Open that offering to change it.`
      return mockError(message, 409, { courseCode: message })
    }
    const { code, name, creditHours } = MOCK_COURSES.find((course) => course.code === courseCode)
    const offering = {
      id: `off-${courseCode.replace(' ', '').toLowerCase()}-${termId}`,
      termId,
      course: { code, name, creditHours },
      eligibleGroups,
      instructors,
      status: PUBLICATION_STATUS.UNPUBLISHED,
      publishBlockedReason: 'it has no lecture, tutorial or lab groups yet',
      slots: [],
    }
    mockStore.push(offering)
    return mockResponse(offering)
  }
  const { data } = await apiClient.post('/offerings', { termId, courseCode, instructors, eligibleGroups })
  return data
}

// ---- Mock-only rules, standing in for the server's checks.

const mockFind = (id) => mockStore.find((offering) => offering.id === id)
const mockNotFound = () => mockError("This offering doesn't exist any more.", 404)

// Why an offering can't be published yet, or null.
function mockReadiness(offering) {
  if (!offering.slots.length) return 'it has no lecture, tutorial or lab groups yet'
  const roomless = offering.slots.filter((slot) => !slot.room).length
  if (roomless) return `${roomless} ${roomless === 1 ? 'group has' : 'groups have'} no room`
  return null
}

// Field errors for a slot being added or changed (req 25), or null.
function mockSlotErrors(offering, slot, slotId) {
  const errors = {}
  if (offering.slots.some((other) => other.id !== slotId && other.type === slot.type && other.group === slot.group)) {
    errors.group = `${SESSION_TYPE_LABELS[slot.type]} ${slot.group} already exists in this offering. Use another group number.`
  }
  for (const other of mockStore.filter((item) => item.termId === offering.termId)) {
    const clash = other.slots.find((taken) => taken.id !== slotId && taken.room === slot.room && taken.day === slot.day && taken.slot === slot.slot)
    if (clash) {
      errors.room = `${slot.room} is already booked on ${dayLabel(slot.day)}, slot ${slot.slot}, by ${other.course.code} ${SESSION_TYPE_LABELS[clash.type]} ${clash.group}. Pick another room or time.`
      break
    }
  }
  const assigned = offering.slots.find((existing) => existing.id === slotId)?.assigned ?? 0
  if (slot.capacity < assigned) errors.capacity = `Capacity can't be lower than the ${assigned} students already assigned to this group.`
  return Object.keys(errors).length ? errors : null
}

// GET /offerings/:id
// One offering with all of its details and slots (req 23). Same shape as an
// item of getOfferings. `remaining` capacity is capacity - assigned.
// Errors: 404
export async function getOffering(id) {
  if (USE_MOCKS) return mockFind(id) ? mockResponse(mockFind(id)) : mockNotFound()
  const { data } = await apiClient.get(`/offerings/${id}`)
  return data
}

// PATCH /offerings/:id
// Request:  { instructors, eligibleGroups }
// Response: the offering
export async function updateOffering(id, { instructors, eligibleGroups }) {
  if (USE_MOCKS) {
    const offering = mockFind(id)
    if (!offering) return mockNotFound()
    Object.assign(offering, { instructors, eligibleGroups })
    return mockResponse(offering)
  }
  const { data } = await apiClient.patch(`/offerings/${id}`, { instructors, eligibleGroups })
  return data
}

// DELETE /offerings/:id
// Response: 204
// Errors:   409 the offering has assigned students (req 26). The message says why.
export async function deleteOffering(id) {
  if (USE_MOCKS) {
    const offering = mockFind(id)
    if (!offering) return mockNotFound()
    const assigned = Math.max(0, ...offering.slots.map((slot) => slot.assigned))
    if (assigned > 0) return mockError(`${offering.course.code} has students assigned to its groups, so it can't be deleted.`, 409)
    mockStore.splice(mockStore.indexOf(offering), 1)
    return mockResponse(null)
  }
  await apiClient.delete(`/offerings/${id}`)
  return null
}

// POST /offerings/:id/slots
// Request:  { type, group, day, slot, room, capacity }
// Response: the offering
// Errors:   409 with fieldErrors: room (timetable conflict), group (duplicate)
export async function createSlot(offeringId, slot) {
  if (USE_MOCKS) {
    const offering = mockFind(offeringId)
    if (!offering) return mockNotFound()
    const errors = mockSlotErrors(offering, slot, null)
    if (errors) return mockError('The slot could not be added.', 409, errors)
    offering.slots.push({ ...slot, id: `slot-new-${Date.now()}`, assigned: 0 })
    offering.publishBlockedReason = mockReadiness(offering)
    return mockResponse(offering)
  }
  const { data } = await apiClient.post(`/offerings/${offeringId}/slots`, slot)
  return data
}

// PATCH /offerings/:id/slots/:slotId
// Request:  { type, group, day, slot, room, capacity }
// Response: the offering
// Errors:   409 with fieldErrors: room (timetable conflict), capacity (below
//           the assigned-student count), group (duplicate) (req 25)
export async function updateSlot(offeringId, slotId, slot) {
  if (USE_MOCKS) {
    const offering = mockFind(offeringId)
    if (!offering) return mockNotFound()
    const errors = mockSlotErrors(offering, slot, slotId)
    if (errors) return mockError('The slot could not be saved.', 409, errors)
    Object.assign(offering.slots.find((existing) => existing.id === slotId), slot)
    offering.publishBlockedReason = mockReadiness(offering)
    return mockResponse(offering)
  }
  const { data } = await apiClient.patch(`/offerings/${offeringId}/slots/${slotId}`, slot)
  return data
}

// DELETE /offerings/:id/slots/:slotId
// Response: the offering
// Errors:   409 the slot has assigned students (req 26). The message says why.
export async function deleteSlot(offeringId, slotId) {
  if (USE_MOCKS) {
    const offering = mockFind(offeringId)
    if (!offering) return mockNotFound()
    const slot = offering.slots.find((existing) => existing.id === slotId)
    if (slot.assigned > 0) return mockError(`${SESSION_TYPE_LABELS[slot.type]} ${slot.group} has ${slot.assigned} assigned students, so it can't be deleted.`, 409)
    offering.slots = offering.slots.filter((existing) => existing.id !== slotId)
    offering.publishBlockedReason = mockReadiness(offering)
    return mockResponse(offering)
  }
  const { data } = await apiClient.delete(`/offerings/${offeringId}/slots/${slotId}`)
  return data
}

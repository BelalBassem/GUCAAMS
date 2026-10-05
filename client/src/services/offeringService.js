import { MOCK_COURSES } from '../mocks/courses.js'
import { MOCK_OFFERINGS, MOCK_TERMS } from '../mocks/offerings.js'
import { PUBLICATION_STATUS } from '../utils/statuses.js'
import { SESSION_TYPE_LABELS, dayLabel } from '../utils/timetable.js'
import apiClient, { USE_MOCKS, mockError, mockResponse } from './apiClient.js'

// Contract status for every function in this file: proposed (Mazen).

// Mock mode keeps offerings in memory, so changes survive moving between pages
// (not a browser refresh).
const mockStore = structuredClone(MOCK_OFFERINGS)

// The schedule-template mocks build on the same offerings.
export const mockOfferingStore = mockStore

// GET /terms
// Response: { terms: [{ id, name ('Winter 2026'), active }] }
export async function getTerms() {
  if (USE_MOCKS) return mockResponse({ terms: MOCK_TERMS })
  const { data } = await apiClient.get('/terms')
  return data
}

// GET /offerings?termId=
// Every offering of one academic term (reqs 22, 23, 27).
// Response: { offerings: [{
//   id, termId,
//   course: { code, name, creditHours },
//   eligibleGroups: [{ major, semester }],
//   instructors: [fullName],
//   status: 'PUBLISHED' | 'UNPUBLISHED',
//   publishBlockedReason,   why it can't be published yet, or null
//   slots: [{ id, type ('LECTURE' | 'TUTORIAL' | 'LAB'), group, day, slot, room, capacity, assigned }],
// }] }
export async function getOfferings(termId) {
  if (USE_MOCKS) return mockResponse({ offerings: mockStore.filter((offering) => offering.termId === termId) })
  const { data } = await apiClient.get('/offerings', { params: { termId } })
  return data
}

// PATCH /offerings/:id/publication
// Request:  { status: 'PUBLISHED' | 'UNPUBLISHED' }
// Response: the offering
// Errors:   409 unpublishing would invalidate an active or processed schedule;
//           409 the offering is not ready to publish. The message says why.
export async function setOfferingPublication(id, status) {
  if (USE_MOCKS) {
    const offering = mockStore.find((item) => item.id === id)
    if (status === PUBLICATION_STATUS.UNPUBLISHED) {
      const assigned = Math.max(0, ...offering.slots.map((slot) => slot.assigned))
      if (assigned > 0) return mockError(`${offering.course.code} is part of schedules that are already assigned to students, so it can't be unpublished.`, 409)
    } else if (offering.publishBlockedReason) {
      return mockError(`${offering.course.code} can't be published yet: ${offering.publishBlockedReason}.`, 409)
    }
    offering.status = status
    return mockResponse(offering)
  }
  const { data } = await apiClient.patch(`/offerings/${id}/publication`, { status })
  return data
}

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

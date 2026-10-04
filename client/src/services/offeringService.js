import { MOCK_COURSES } from '../mocks/courses.js'
import { MOCK_OFFERINGS, MOCK_TERMS } from '../mocks/offerings.js'
import { PUBLICATION_STATUS } from '../utils/statuses.js'
import apiClient, { USE_MOCKS, mockError, mockResponse } from './apiClient.js'

// Contract status for every function in this file: proposed (Mazen).

// Mock mode keeps offerings in memory, so changes survive moving between pages
// (not a browser refresh).
const mockStore = structuredClone(MOCK_OFFERINGS)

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

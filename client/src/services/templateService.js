import { MOCK_TEMPLATES } from '../mocks/templates.js'
import { PUBLICATION_STATUS } from '../utils/statuses.js'
import apiClient, { USE_MOCKS, mockError, mockResponse } from './apiClient.js'
import { mockOfferingStore } from './offeringService.js'

// Contract status for every function in this file: proposed (Mazen).

// Mock mode keeps templates in memory, so changes survive moving between pages
// (not a browser refresh).
const mockStore = structuredClone(MOCK_TEMPLATES)

// ---- Mock-only helpers, standing in for the server.

// Published offerings a major and semester may take in a term.
const mockEligibleOfferings = (template) =>
  mockOfferingStore.filter(
    (offering) =>
      offering.termId === template.termId &&
      offering.status === PUBLICATION_STATUS.PUBLISHED &&
      offering.eligibleGroups.some((group) => group.major === template.major && group.semester === template.semester),
  )

const mockSession = (offering, slot) => ({
  id: slot.id,
  day: slot.day,
  slot: slot.slot,
  code: offering.course.code,
  name: offering.course.name,
  type: slot.type,
  group: slot.group,
  room: slot.room,
  remaining: slot.capacity - slot.assigned,
})

// The template as the API returns it: its placed sessions, and how many
// sessions it needs (one per lecture, tutorial and lab of every eligible course).
function mockView(template) {
  const offerings = mockEligibleOfferings(template)
  const sessions = offerings.flatMap((offering) => offering.slots.filter((slot) => template.slotIds.includes(slot.id)).map((slot) => mockSession(offering, slot)))
  const requiredCount = offerings.reduce((total, offering) => total + new Set(offering.slots.map((slot) => slot.type)).size, 0)
  const { slotIds: _slotIds, ...rest } = template
  return { ...rest, sessions, requiredCount }
}

// The usual slots of a study group: the first lecture, and the tutorial and
// lab that carry the group's number.
export function mockGroupSlotIds(template) {
  const number = template.group.slice(1)
  return mockEligibleOfferings(template).flatMap((offering) =>
    offering.slots.filter((slot) => slot.group === 'L1' || slot.group === `T${number}` || slot.group === `P${number}`).map((slot) => slot.id),
  )
}

// Fixture templates start with their group's slots; `missing` leaves some out.
for (const template of mockStore) {
  if (!template.slotIds) template.slotIds = mockGroupSlotIds(template).slice(0, template.missing ? -template.missing : undefined)
}

// GET /schedule-templates?termId=
// The standard schedule templates of a term (reqs 28, 29).
// Response: { templates: [{
//   id, termId, major, semester, group ('T7'),
//   status: 'DRAFT' | 'PUBLISHED',
//   assignedStudents,   normal students whose schedule comes from this template
//   updatedAt,
//   requiredCount,      sessions a complete template has: one per lecture,
//                       tutorial and lab of every published, eligible offering
//   sessions: [{ id (the offering slot's id), day, slot, code, name, type, group, room, remaining }],
// }] }
export async function getTemplates(termId) {
  if (USE_MOCKS) return mockResponse({ templates: mockStore.filter((template) => template.termId === termId).map(mockView) })
  const { data } = await apiClient.get('/schedule-templates', { params: { termId } })
  return data
}

// DELETE /schedule-templates/:id
// Response: 204
// Errors:   409 students are assigned to the template's group. The message says why.
export async function deleteTemplate(id) {
  if (USE_MOCKS) {
    const template = mockStore.find((item) => item.id === id)
    if (template.assignedStudents > 0) {
      return mockError(`${template.assignedStudents} students get their schedule from this template. Move them to another group before deleting it.`, 409)
    }
    mockStore.splice(mockStore.indexOf(template), 1)
    return mockResponse(null)
  }
  await apiClient.delete(`/schedule-templates/${id}`)
  return null
}

import { MOCK_OFFERINGS, MOCK_TERMS } from '../mocks/offerings.js'
import { MOCK_GROUP_CAPACITY, MOCK_NORMAL_STUDENTS } from '../mocks/groupAssignments.js'
import { MOCK_TEMPLATES } from '../mocks/templates.js'
import { PUBLICATION_STATUS, TEMPLATE_STATUS } from '../utils/statuses.js'
import { DAYS } from '../utils/timetable.js'
import apiClient, { USE_MOCKS, mockError, mockResponse } from './apiClient.js'

// Contract status for every function in this file: proposed (Mazen).

// Mock mode keeps templates in memory, so changes survive moving between pages
// (not a browser refresh).
const mockStore = structuredClone(MOCK_TEMPLATES)

// The template fixtures are built on offering fixtures in the earlier
// one-slot-per-row shape. The offerings pages no longer use them.
const mockOfferingStore = structuredClone(MOCK_OFFERINGS)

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
  const { slotIds: _slotIds, missing: _missing, ...rest } = template
  return { ...rest, sessions, requiredCount }
}

// The template with everything the editor needs to build it.
function mockEditorView(template) {
  const offerings = mockEligibleOfferings(template)
  return {
    ...mockView(template),
    requirements: offerings.flatMap((offering) => [...new Set(offering.slots.map((slot) => slot.type))].map((type) => ({ code: offering.course.code, name: offering.course.name, type }))),
    availableSlots: offerings.flatMap((offering) => offering.slots.filter((slot) => slot.room).map((slot) => mockSession(offering, slot))),
  }
}

const mockNotFound = () => mockError("This template doesn't exist any more.", 404)

// Why a set of slots can't be published, or null.
function mockPublishProblem(view) {
  if (view.sessions.length < view.requiredCount) return 'Every course needs its lecture, tutorial and lab placed before the template can be published.'
  const cells = new Set(view.sessions.map((session) => `${session.day}-${session.slot}`))
  if (cells.size < view.sessions.length) return 'Two sessions overlap. Resolve the clash before publishing.'
  return null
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

// GET /schedule-templates/options
// The terms a coordinator may build templates for. GET /terms is for
// administrators only, so the template pages read their terms from here.
// Server:   { terms: [{ _id, name }], majors: [{ _id, name }], offerings: [] }
// Returns:  { terms: [{ id, name, active }] }
export async function getTerms() {
  if (USE_MOCKS) return mockResponse({ terms: MOCK_TERMS })
  const { data } = await apiClient.get('/schedule-templates/options')
  return { terms: data.terms.map((term) => ({ id: term._id, name: term.name, active: false })) }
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

// GET /schedule-templates/:id
// One template with what the editor needs (reqs 28, 29).
// Response: a template as in getTemplates, plus
//   requirements: [{ code, name, type }]   one per lecture, tutorial and lab of
//                                          every published, eligible offering
//   availableSlots: [session]              every slot of those offerings that
//                                          can be placed (same shape as `sessions`)
// Errors: 404
export async function getTemplate(id) {
  if (USE_MOCKS) {
    const template = mockStore.find((item) => item.id === id)
    return template ? mockResponse(mockEditorView(template)) : mockNotFound()
  }
  const { data } = await apiClient.get(`/schedule-templates/${id}`)
  return data
}

// POST /schedule-templates
// Creates a draft template identified by major, semester and study group (req 28).
// Request:  { termId, major, semester, group, prefill }   prefill: start with the
//           group's own lecture, tutorial and lab slots
// Response: the template (as getTemplate)
// Errors:   409 a template for that group already exists (fieldErrors.group)
export async function createTemplate({ termId, major, semester, group, prefill }) {
  if (USE_MOCKS) {
    if (mockStore.some((item) => item.termId === termId && item.major === major && item.semester === semester && item.group === group)) {
      const message = `A template for ${major} semester ${semester}, group ${group} already exists. Open it from the list to change it.`
      return mockError(message, 409, { group: message })
    }
    const template = { id: `tpl-${major.toLowerCase()}-${semester}-${group.toLowerCase()}`, termId, major, semester, group, status: TEMPLATE_STATUS.DRAFT, assignedStudents: 0, updatedAt: new Date().toISOString(), slotIds: [] }
    if (prefill) template.slotIds = mockGroupSlotIds(template)
    mockStore.push(template)
    return mockResponse(mockEditorView(template))
  }
  const { data } = await apiClient.post('/schedule-templates', { termId, major, semester, group, prefill })
  return data
}

// PUT /schedule-templates/:id
// Saves the template's slots and status (req 29).
// Request:  { slotIds: [offering slot ids], status: 'DRAFT' | 'PUBLISHED' }
// Response: the template (as getTemplate)
// Errors:   409 it can't be published: a required slot is missing or two
//           sessions clash. The message says which.
export async function saveTemplate(id, { slotIds, status }) {
  if (USE_MOCKS) {
    const template = mockStore.find((item) => item.id === id)
    if (!template) return mockNotFound()
    const next = { ...template, slotIds, status }
    const problem = status === TEMPLATE_STATUS.PUBLISHED ? mockPublishProblem(mockView(next)) : null
    if (problem) return mockError(problem, 409)
    Object.assign(template, next, { updatedAt: new Date().toISOString() })
    return mockResponse(mockEditorView(template))
  }
  const { data } = await apiClient.put(`/schedule-templates/${id}`, { slotIds, status })
  return data
}

// ---- Group assignments (req 30)

const mockStudents = structuredClone(MOCK_NORMAL_STUDENTS)

const mockGroupView = (template) => ({
  templateId: template.id,
  major: template.major,
  semester: template.semester,
  group: template.group,
  status: template.status,
  capacity: MOCK_GROUP_CAPACITY,
  assigned: template.assignedStudents,
  daysOff: DAYS.map((day) => day.key).filter((day) => !mockView(template).sessions.some((session) => session.day === day)),
})

// GET /group-assignments?termId=
// Normal students and the standard schedule groups of a term.
// Response: {
//   groups: [{ templateId, major, semester, group, status ('DRAFT' | 'PUBLISHED'), capacity, assigned, daysOff: ['TUE'] }],
//   students: [{ id, fullName, email, studentId, major, semester, group }],   group is null when not assigned
// }
export async function getGroupAssignments(termId) {
  if (USE_MOCKS) {
    return mockResponse({ groups: mockStore.filter((template) => template.termId === termId).map(mockGroupView), students: mockStudents })
  }
  const { data } = await apiClient.get('/group-assignments', { params: { termId } })
  return data
}

// POST /group-assignments
// Assigns or reassigns normal students to a standard schedule group. Their
// processed schedule then comes from that group's published template.
// Request:  { templateId, studentIds }
// Response: same as getGroupAssignments
// Errors:   409 the group's template is not published, the group has too few
//           seats left, or a student's major or semester doesn't match. The
//           message says which.
export async function assignStudentsToGroup({ templateId, studentIds }) {
  if (USE_MOCKS) {
    const template = mockStore.find((item) => item.id === templateId)
    const students = mockStudents.filter((student) => studentIds.includes(student.id))
    const joining = students.filter((student) => student.group !== template.group)
    if (template.status !== TEMPLATE_STATUS.PUBLISHED) return mockError(`The template of group ${template.group} is not published yet, so students can't be assigned to it.`, 409)
    if (students.some((student) => student.major !== template.major || student.semester !== template.semester)) {
      return mockError(`Group ${template.group} is for ${template.major} semester ${template.semester} students only.`, 409)
    }
    const left = MOCK_GROUP_CAPACITY - template.assignedStudents
    if (joining.length > left) return mockError(`Group ${template.group} has only ${left} seats left.`, 409)
    for (const student of joining) {
      const previous = mockStore.find((item) => item.termId === template.termId && item.major === student.major && item.semester === student.semester && item.group === student.group)
      if (previous) previous.assignedStudents -= 1
      student.group = template.group
    }
    template.assignedStudents += joining.length
    return mockResponse({ groups: mockStore.filter((item) => item.termId === template.termId).map(mockGroupView), students: mockStudents })
  }
  const { data } = await apiClient.post('/group-assignments', { templateId, studentIds })
  return data
}

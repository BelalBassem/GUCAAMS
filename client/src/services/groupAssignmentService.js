import { MOCK_GROUP_CAPACITY, MOCK_NORMAL_STUDENTS } from '../mocks/groupAssignments.js'
import { MOCK_OFFERINGS, MOCK_TERMS } from '../mocks/offerings.js'
import { MOCK_TEMPLATES } from '../mocks/templates.js'
import { PUBLICATION_STATUS, TEMPLATE_STATUS } from '../utils/statuses.js'
import { DAYS } from '../utils/timetable.js'
import apiClient, { USE_MOCKS, mockError, mockResponse } from './apiClient.js'

// Not integrated yet (req 30). The server can assign a student to a group
// (POST /schedule-assignments) and report who is in which group
// (GET /schedule-assignments?termId=), but nothing lists the students
// themselves; that is Karam's student directory (BACKEND_QUESTIONS.txt 3.1).
// Until then this page runs on its own fixtures: terms, templates and students.
// Contract status for every function in this file: proposed.

export async function getTerms() {
  if (USE_MOCKS) return mockResponse({ terms: MOCK_TERMS })
  const { data } = await apiClient.get('/schedule-templates/options')
  return { terms: data.terms.map((term) => ({ id: term._id, name: term.name, active: false })) }
}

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



// The usual slots of a study group: the first lecture, and the tutorial and
// lab that carry the group's number.
function mockGroupSlotIds(template) {
  const number = template.group.slice(1)
  return mockEligibleOfferings(template).flatMap((offering) =>
    offering.slots.filter((slot) => slot.group === 'L1' || slot.group === `T${number}` || slot.group === `P${number}`).map((slot) => slot.id),
  )
}

// Fixture templates start with their group's slots; `missing` leaves some out.
for (const template of mockStore) {
  if (!template.slotIds) template.slotIds = mockGroupSlotIds(template).slice(0, template.missing ? -template.missing : undefined)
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

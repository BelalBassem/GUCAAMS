import { majorCode } from '../utils/formatters.js'
import { TEMPLATE_STATUS } from '../utils/statuses.js'
import { WEEK_PATTERNS, dayKey } from '../utils/timetable.js'
import apiClient, { ApiError } from './apiClient.js'
import { toTerm } from './offeringService.js'

// Contract status for every function in this file: agreed with Mazen, read
// from server/controllers/standardScheduleTemplateController.js. Every function
// calls the server. All endpoints are for coordinators only.
//
// The server stores a template as { courses: [{ offeringId, groupIds }] }. The
// pages work with groups to place and the sessions they put on the timetable:
//
//   slot (a lecture, tutorial or lab group of a published offering):
//     { id (group id), offeringId, code, name, type, group ('T7'), number, remaining,
//       instructors: [fullName], meetings: [{ id, day, slot, weekPattern, room }] }
//   session (one meeting of a placed group, as WeeklyTimetable draws it):
//     { id (meeting id), groupId, day, slot, weekPattern, code, name, type, group, room, remaining }
//   template:
//     { id, termId, majorId, major (code), majorName, semester, group ('T7'), number,
//       status ('DRAFT' | 'PUBLISHED'), updatedAt,
//       assignedStudents,   normal students whose schedule comes from it
//       remainingSeats,     students it can still take: what its fullest group has left;
//                           null unless it is published and valid
//       slotIds,            the groups it holds
//       sessions,           their meetings
//       requiredCount,      groups a complete template has: one per lecture, tutorial
//                           and lab of every published offering the group may take
//       issues: [text] }    what the server says is still wrong with it

const TYPE_PREFIX = { LECTURE: 'L', TUTORIAL: 'T', LAB: 'P' }
const HOURS = { LECTURE: 'lectureHours', TUTORIAL: 'tutorialHours', LAB: 'labHours' }

const toMajor = (major) => ({ id: major._id, name: major.name, code: majorCode(major.name) })

function toSlot(group, offeringId, course) {
  const type = group.type.toUpperCase()
  return {
    id: group._id,
    offeringId,
    code: course?.code ?? 'Unknown course',
    name: course?.name ?? '',
    type,
    group: `${TYPE_PREFIX[type]}${group.groupNumber}`,
    number: group.groupNumber,
    remaining: group.remainingCapacity,
    instructors: (group.instructors ?? []).map((instructor) => instructor.name),
    meetings: group.meetings.map((meeting) => ({
      id: meeting._id,
      day: dayKey(meeting.day),
      slot: meeting.slot ?? null,
      weekPattern: meeting.weekPattern ?? WEEK_PATTERNS.EVERY_WEEK,
      room: meeting.room,
    })),
  }
}

// The timetable sessions of a set of placed groups. A meeting saved before
// slots existed has no place on the grid and is left out.
export function sessionsOf(slots) {
  return slots.flatMap((slot) =>
    slot.meetings
      .filter((meeting) => meeting.slot !== null)
      .map((meeting) => ({ id: meeting.id, groupId: slot.id, day: meeting.day, slot: meeting.slot, weekPattern: meeting.weekPattern, code: slot.code, name: slot.name, type: slot.type, group: slot.group, room: meeting.room, remaining: slot.remaining })),
  )
}

// What a major and semester may take in a term, from the options endpoint:
// the groups that can be placed, and one requirement per part of each course.
function toCatalogue(offerings) {
  const availableSlots = offerings.flatMap((offering) => offering.groups.map((group) => toSlot(group, offering.offeringId, offering.course)))
  const requirements = offerings.flatMap((offering) =>
    Object.keys(HOURS)
      .filter((type) => offering.course[HOURS[type]] > 0)
      .map((type) => ({ code: offering.course.code, name: offering.course.name, type })),
  )
  return { availableSlots, requirements }
}

function toTemplate(template, { summary, catalogue, issues = [] }) {
  const slotIds = template.courses.flatMap((course) => course.groupIds.map(String))
  const placed = catalogue.availableSlots.filter((slot) => slotIds.includes(slot.id))
  return {
    id: template._id,
    termId: template.term?._id ?? template.term,
    majorId: template.major?._id ?? null,
    major: majorCode(template.major?.name),
    majorName: template.major?.name ?? '',
    semester: template.semester,
    group: `T${template.studyGroupNumber}`,
    number: template.studyGroupNumber,
    status: template.status === 'published' ? TEMPLATE_STATUS.PUBLISHED : TEMPLATE_STATUS.DRAFT,
    updatedAt: template.updatedAt,
    assignedStudents: summary?.assignedStudentCount ?? 0,
    remainingSeats: summary?.remainingCapacity ?? null,
    slotIds,
    sessions: sessionsOf(placed),
    requiredCount: catalogue.requirements.length,
    issues: issues.length ? issues : (summary?.validationIssues ?? []),
  }
}

async function getCatalogue(termId, majorId, semester) {
  const { data } = await apiClient.get('/schedule-templates/options', { params: { termId, majorId, semester } })
  return toCatalogue(data.offerings)
}

// GET /schedule-assignments?termId=
// Server:   { templates: [{ templateId, assignedStudentCount, remainingCapacity, validationIssues, ... }], assignments }
// Returns:  the template summaries by template id
async function getSummaries(termId) {
  const { data } = await apiClient.get('/schedule-assignments', { params: { termId } })
  return new Map(data.templates.map((summary) => [String(summary.templateId), summary]))
}

// GET /schedule-templates/options
// What the template pages choose from. GET /terms and GET /majors are for
// administrators only, so coordinators read them here.
// Server:   { terms: [{ _id, name, ...the six term dates }], majors: [{ _id, name }], offerings: [] }
// Returns:  { terms: [{ id, name, active, ...dates }], majors: [{ id, name, code }] }, terms newest first
export async function getTemplateOptions() {
  const { data } = await apiClient.get('/schedule-templates/options')
  const terms = data.terms.map(toTerm).sort((a, b) => new Date(b.registrationStart) - new Date(a.registrationStart) || a.name.localeCompare(b.name))
  return { terms, majors: data.majors.map(toMajor) }
}

// The terms a coordinator may build templates for. Returns { terms }.
export async function getTerms() {
  const { terms } = await getTemplateOptions()
  return { terms }
}

// GET /schedule-templates?termId=
// The standard schedule templates of a term, archived ones left out (reqs 28, 29).
// Also reads GET /schedule-assignments?termId= for the student counts, and
// GET /schedule-templates/options?termId=&majorId=&semester= once per major
// and semester for what each template still needs.
// Server:   { templates: [{ _id, term, major: { _id, name }, semester, studyGroupNumber,
//             status ('draft' | 'published'), courses: [{ offeringId, groupIds }], updatedAt }] }
// Returns:  { templates: [template] }
export async function getTemplates(termId) {
  const [{ data }, summaries] = await Promise.all([apiClient.get('/schedule-templates', { params: { termId } }), getSummaries(termId)])
  const cohorts = new Map()
  for (const template of data.templates) {
    const key = `${template.major?._id}|${template.semester}`
    if (template.major && !cohorts.has(key)) cohorts.set(key, getCatalogue(termId, template.major._id, template.semester))
  }
  const templates = []
  for (const template of data.templates) {
    const catalogue = (await cohorts.get(`${template.major?._id}|${template.semester}`)) ?? { availableSlots: [], requirements: [] }
    templates.push(toTemplate(template, { summary: summaries.get(String(template._id)), catalogue }))
  }
  return { templates }
}

// GET /schedule-templates/:id
// One template with what the editor needs (reqs 28, 29).
// Server:   { template, validationIssues, readyForPublication }
// Returns:  a template, plus
//   requirements: [{ code, name, type }]   one per lecture, tutorial and lab of
//                                          every published offering the group may take
//   availableSlots: [slot]                 every group of those offerings
// Errors:   404
export async function getTemplate(id) {
  const { data } = await apiClient.get(`/schedule-templates/${id}`)
  const { template } = data
  const [catalogue, summaries] = await Promise.all([getCatalogue(template.term._id, template.major._id, template.semester), getSummaries(template.term._id)])
  return { ...toTemplate(template, { summary: summaries.get(String(template._id)), catalogue, issues: data.validationIssues }), ...catalogue }
}

// [{ offeringId, groupIds }] for a set of placed groups.
function toCourses(slots) {
  const courses = new Map()
  for (const slot of slots) courses.set(slot.offeringId, [...(courses.get(slot.offeringId) ?? []), slot.id])
  return [...courses].map(([offeringId, groupIds]) => ({ offeringId, groupIds }))
}

// The usual groups of a study group: the first lecture of each course, and
// the tutorial and lab that carry the group's number.
function ownSlots(availableSlots, number) {
  const lectures = new Map()
  for (const slot of availableSlots) {
    if (slot.type === 'LECTURE' && (!lectures.has(slot.offeringId) || slot.number < lectures.get(slot.offeringId).number)) lectures.set(slot.offeringId, slot)
  }
  return [...lectures.values(), ...availableSlots.filter((slot) => slot.type !== 'LECTURE' && slot.number === number)]
}

// POST /schedule-templates
// Creates a draft template identified by major, semester and study group (req 28).
// Takes:    { termId, majorId, semester, group ('T7'), prefill }   prefill: start
//           with the group's own lecture, tutorial and lab groups
// Request:  { termId, majorId, semester, studyGroupNumber, courses: [{ offeringId, groupIds }] }
// Server:   201 { template, validationIssues, readyForPublication }
// Returns:  the template (as getTemplate)
// Errors:   409 a template for that group already exists (fieldErrors.group)
export async function createTemplate({ termId, majorId, semester, group, prefill }) {
  const number = Number(group.slice(1))
  const courses = prefill ? toCourses(ownSlots((await getCatalogue(termId, majorId, semester)).availableSlots, number)) : []
  try {
    const { data } = await apiClient.post('/schedule-templates', { termId, majorId, semester, studyGroupNumber: number, courses })
    return getTemplate(data.template._id)
  } catch (error) {
    if (!/already exists/i.test(error.message)) throw error
    const message = `A template for group ${group} of this major and semester already exists. Open it from the list to change it.`
    throw new ApiError({ message, status: error.status, fieldErrors: { group: message }, cause: error })
  }
}

// PATCH /schedule-templates/:id               { courses: [{ offeringId, groupIds }] }
// PATCH /schedule-templates/:id/publication   { status: 'PUBLISHED' }
// Saves a template's groups (req 29), then publishes it when asked. A draft
// may be incomplete. A published template stays published: it must remain
// complete and free of clashes, and every student whose schedule comes from
// it is moved to the new groups in the same request.
// Takes:    the template as loaded, and { slotIds: [group ids], publish }
// Server:   { template, validationIssues, readyForPublication, updatedScheduleCount }
// Returns:  the template (as getTemplate), plus
//   updatedSchedules   student schedules the save changed (0 for a draft)
// Errors:   409 it can't be published, or a published template would stop
//           being complete: a part of a course has no group, or two sessions
//           clash; 409 a group it moves to has too few seats for the assigned
//           students. The message says which. When publishing is refused the
//           draft has still been saved; when a published edit is refused
//           nothing has changed.
export async function saveTemplate(template, { slotIds, publish = false }) {
  const slots = template.availableSlots.filter((slot) => slotIds.includes(slot.id))
  const { data } = await apiClient.patch(`/schedule-templates/${template.id}`, { courses: toCourses(slots) })
  if (publish) await apiClient.patch(`/schedule-templates/${template.id}/publication`, { status: 'PUBLISHED' })
  return { ...(await getTemplate(template.id)), updatedSchedules: data.updatedScheduleCount ?? 0 }
}

// PATCH /schedule-templates/:id/publication   { status: 'UNPUBLISHED' }
// Turns a published template back into a draft.
// Returns:  the template (as getTemplate)
// Errors:   409 students get their schedule from it
export async function unpublishTemplate(id) {
  await apiClient.patch(`/schedule-templates/${id}/publication`, { status: 'UNPUBLISHED' })
  return getTemplate(id)
}

// Not available: deleting a template. The server has no endpoint for it
// (BACKEND_QUESTIONS.txt 2.5).

import { majorCode } from '../utils/formatters.js'
import { INSTRUCTOR_TYPE_FOR } from '../utils/offerings.js'
import { TEMPLATE_KINDS, groupLabel } from '../utils/templates.js'
import { DAYS, SESSION_TYPES, WEEK_PATTERNS } from '../utils/timetable.js'
import apiClient from './apiClient.js'
import { getOfferings, getTerms } from './offeringService.js'

// Contract status for every function in this file: agreed with Belal, from his
// handoff of 8 Oct 2026, read from server/controllers/generatedScheduleTemplateService.js
// and server/config/generatedTimetable.js. Every function calls the server.
// The template endpoints are for coordinators only.
//
// Schedules are generated, not built by hand. For a cohort (a term, a major
// and a semester) the server first creates one lecture template per lecture
// group of up to 200 students, then one tutorial and one lab template per
// tutorial number of up to 20. A template is a week of six days and five
// slots; a cell holds one weekly meeting, or an odd-week and an even-week one.
// Templates are not published and no student is assigned to them yet: the
// server has neither endpoint (BACKEND_QUESTIONS.txt 9.2, 9.3).
//
//   session (one meeting, as WeeklyTimetable draws it):
//     { id, day ('SAT'), slot (1-5), weekPattern, type ('LECTURE' | 'TUTORIAL' | 'LAB'),
//       offeringId, code, name,      the course; when it can't be read (see getLookups) the code is
//                                    'Ref ' and the end of the offering's id, and the name is empty
//       group ('L1', 'T3', 'P3'),
//       roomId, room (its location),
//       instructor: { userId, name, email, instructorType } }
//   template:
//     { id, kind (TEMPLATE_KINDS), type (what its sessions are: 'LECTURE', 'TUTORIAL' or 'LAB'),
//       termId, majorId, semester, groupNumber, tutorialNumber (null for a lecture template),
//       plannedStudents,   students the group is sized for; nobody is assigned yet
//       capacity,          200 for lectures, 20 for tutorials and labs
//       updatedAt, sessions: [session] }

const PATHS = {
  [TEMPLATE_KINDS.LECTURE]: '/lecture-schedule-templates',
  [TEMPLATE_KINDS.TUTORIAL]: '/tutorial-schedule-templates',
}

// The server names a cell's meeting by the weeks it is held in.
const PATTERN_FIELDS = {
  everyWeek: WEEK_PATTERNS.EVERY_WEEK,
  oddWeeks: WEEK_PATTERNS.ODD_WEEKS,
  evenWeeks: WEEK_PATTERNS.EVEN_WEEKS,
}

// 'saturday' for 'SAT': the server's field for each day.
const dayField = (day) => day.label.toLowerCase()

const toServerCohort = ({ termId, majorId, semester }) => ({ academicTermId: termId, majorId, semesterNumber: Number(semester) })

// Answers with `fallback` when the signed-in role may not read the endpoint.
async function optional(request, fallback) {
  try {
    return await request()
  } catch (error) {
    if (error.status === 403) return fallback
    throw error
  }
}

// GET /rooms   (every signed-in role)
// Server:   { rooms: [{ _id, roomType ('LECTURE' | 'TUTORIAL' | 'LAB'), roomLocation }] }, by type then location
// Returns:  [{ id, type, location }]
async function getRooms() {
  const { data } = await apiClient.get('/rooms')
  return data.rooms.map((room) => ({ id: String(room._id), type: room.roomType, location: room.roomLocation }))
}

// What turns the ids of a meeting into names: the rooms, and the term's course
// offerings with their instructor rosters. GET /offerings is for
// administrators only, so for a coordinator `offerings` is null and sessions
// can't name their course (BACKEND_QUESTIONS.txt 9.1).
// Returns:  { rooms: [room], offerings: Map(offering id -> offering) | null }
async function getLookups(termId) {
  const [rooms, offered] = await Promise.all([getRooms(), optional(() => getOfferings(termId), null)])
  return { rooms, offerings: offered ? new Map(offered.offerings.map((offering) => [offering.id, offering])) : null }
}

// The sessions of a week of cells: { saturday: [{ everyWeek, oddWeeks, evenWeeks }] x 5, ... }.
function toSessions(days, { groupNumber, tutorialNumber }, lookups) {
  const sessions = []
  for (const day of DAYS) {
    for (const [index, cell] of (days[dayField(day)] ?? []).entries()) {
      for (const [field, weekPattern] of Object.entries(PATTERN_FIELDS)) {
        const meeting = cell?.[field]
        if (!meeting) continue
        const offeringId = String(meeting.courseOffering)
        const course = lookups.offerings?.get(offeringId)?.course
        sessions.push({
          id: `${meeting.componentType}-${day.key}-${index + 1}-${weekPattern}`,
          day: day.key,
          slot: index + 1,
          weekPattern,
          type: meeting.componentType,
          offeringId,
          code: course?.code ?? `Ref ${offeringId.slice(-4).toUpperCase()}`,
          name: course?.name ?? '',
          group: groupLabel(meeting.componentType, groupNumber, tutorialNumber),
          roomId: String(meeting.room),
          room: lookups.rooms.find((room) => room.id === String(meeting.room))?.location ?? 'Unknown room',
          instructor: meeting.instructor,
        })
      }
    }
  }
  return sessions
}

function toTemplate(kind, template, capacities, lookups) {
  const type = kind === TEMPLATE_KINDS.LECTURE ? SESSION_TYPES.LECTURE : template.componentType
  return {
    id: String(template._id),
    kind,
    type,
    termId: String(template.academicTerm),
    majorId: String(template.major),
    semester: template.semesterNumber,
    groupNumber: template.groupNumber,
    tutorialNumber: template.tutorialNumber ?? null,
    plannedStudents: template.plannedStudentCount,
    capacity: capacities[type],
    updatedAt: template.updatedAt,
    sessions: toSessions(template, template, lookups),
  }
}

// The terms a coordinator may generate schedules for. Returns { terms }.
export { getTerms }

// GET /majors   (Administrator only)
// The majors a cohort can be chosen from. A coordinator may not read
// GET /majors, so for that role they come from the students
// (GET /users/students): every major that has a student, which are also the
// only ones a schedule can be generated for (BACKEND_QUESTIONS.txt 9.1).
// Server:   { majors: [{ _id, name }] }, or [{ majorId, major (name), ... }] for the students
// Returns:  { majors: [{ id, name, code ('CSEN') }] }, by code
export async function getCohortMajors() {
  const listed = await optional(async () => (await apiClient.get('/majors')).data.majors.map((major) => [String(major._id), major.name]), null)
  const entries = listed ?? (await apiClient.get('/users/students')).data.filter((student) => student.majorId).map((student) => [String(student.majorId), student.major])
  const majors = [...new Map(entries)].map(([id, name]) => ({ id, name, code: majorCode(name) }))
  return { majors: majors.sort((a, b) => a.code.localeCompare(b.code)) }
}

// GET /lecture-schedule-templates?academicTermId=&majorId=&semesterNumber=
// GET /tutorial-schedule-templates?academicTermId=&majorId=&semesterNumber=
// The generated templates of one cohort (reqs 28, 29). Also reads GET /rooms
// and, when the role may, GET /offerings?termId= for the names.
// Takes:    { termId, majorId, semester }
// Server:   { templates: [{ _id, academicTerm, major, semesterNumber, groupNumber, tutorialNumber?, componentType?,
//             plannedStudentCount, saturday ... thursday: [{ everyWeek, oddWeeks, evenWeeks }] x 5, updatedAt }],
//             capacities: { LECTURE, TUTORIAL, LAB }, slots }, by group, tutorial number and component.
//           A meeting is { courseOffering (id), componentType, instructor: { userId, name, email, instructorType }, room (id) }.
// Returns:  { lectures: [template], tutorials: [template],
//             coursesKnown }   false when the course of a session can't be named
// Errors:   400 the cohort is not valid
export async function getCohortTemplates(cohort) {
  const params = toServerCohort(cohort)
  const [lectures, tutorials, lookups] = await Promise.all([
    apiClient.get(PATHS[TEMPLATE_KINDS.LECTURE], { params }),
    apiClient.get(PATHS[TEMPLATE_KINDS.TUTORIAL], { params }),
    getLookups(cohort.termId),
  ])
  return {
    lectures: lectures.data.templates.map((template) => toTemplate(TEMPLATE_KINDS.LECTURE, template, lectures.data.capacities, lookups)),
    tutorials: tutorials.data.templates.map((template) => toTemplate(TEMPLATE_KINDS.TUTORIAL, template, tutorials.data.capacities, lookups)),
    coursesKnown: Boolean(lookups.offerings),
  }
}

// POST /lecture-schedule-templates/generate
// POST /tutorial-schedule-templates/generate
// Generates and saves the templates of a cohort (req 28): all of them, or none.
// Lectures come first; tutorials and labs are fitted around the saved lectures.
// Takes:    the kind, and { termId, majorId, semester }
// Request:  { academicTermId, majorId, semesterNumber }
// Server:   201 { templates, studentCount, groupCount, subgroupCount, capacities, slots }
// Returns:  { templateCount, studentCount (active students of the major and semester, both types),
//             groupCount (lecture groups), subgroupCount (tutorial numbers over all groups; 0 for lectures) }
// Errors:   409 templates already exist for the cohort (they are edited, never
//           generated again); 409 no published offering or no active student
//           matches; 409 a course has no instructor of the category a part
//           needs, or no room of that type exists; 409 lecture templates must be
//           generated first; 409 no collision-free timetable could be found;
//           404 the term or major doesn't exist. The message says which.
export async function generateTemplates(kind, cohort) {
  const { data } = await apiClient.post(`${PATHS[kind]}/generate`, toServerCohort(cohort))
  return { templateCount: data.templates.length, studentCount: data.studentCount, groupCount: data.groupCount, subgroupCount: data.subgroupCount }
}

// GET /lecture-schedule-templates/:id
// GET /tutorial-schedule-templates/:id
// One template with what the editor needs (reqs 28, 29).
// Server:   { template, combinedSchedule, capacities, slots }. combinedSchedule is a week of cells: for a tutorial
//           or lab template, the lectures of its group with the tutorials and labs of its tutorial number.
// Returns:  a template, plus
//   context: [session]     the other sessions of the same students, which its own must not overlap
//   rooms: [room]          the rooms a session of this template can be held in
//   rosters: { offeringId: [instructor] } | null   who may teach each course's sessions of this type;
//                          null when the offerings can't be read
//   coursesKnown
// Errors:   404
export async function getTemplate(kind, id) {
  const { data } = await apiClient.get(`${PATHS[kind]}/${id}`)
  const lookups = await getLookups(String(data.template.academicTerm))
  const template = toTemplate(kind, data.template, data.capacities, lookups)
  const category = INSTRUCTOR_TYPE_FOR[template.type]
  return {
    ...template,
    context: toSessions(data.combinedSchedule, data.template, lookups).filter((session) => session.type !== template.type),
    rooms: lookups.rooms.filter((room) => room.type === template.type),
    rosters: lookups.offerings
      ? Object.fromEntries(
          [...lookups.offerings].map(([offeringId, offering]) => [
            offeringId,
            offering.instructors.filter((instructor) => instructor.type === category).map((instructor) => ({ userId: instructor.userId, name: instructor.name, email: instructor.email, instructorType: instructor.type })),
          ]),
        )
      : null,
    coursesKnown: Boolean(lookups.offerings),
  }
}

// A meeting as the server takes it. It refuses any field it doesn't know.
function toServerMeeting(session) {
  const { userId, name, email, instructorType } = session.instructor
  return {
    courseOffering: session.offeringId,
    componentType: session.type,
    instructor: { ...(userId ? { userId: String(userId) } : {}), name, ...(email ? { email } : {}), instructorType },
    room: session.roomId,
  }
}

// PATCH /lecture-schedule-templates/:id
// PATCH /tutorial-schedule-templates/:id
// Saves a template's week (req 29): sessions moved to another day, slot or
// week, or given another room or instructor. Every course keeps the number of
// weekly and alternating sessions its hours call for.
// Takes:    the template as loaded, and its sessions as they now are
// Request:  { saturday ... thursday: [{ everyWeek, oddWeeks, evenWeeks }] x 5 }, each a meeting or null
// Server:   { template }
// Returns:  the template (as getTemplate)
// Errors:   409 an instructor, a room or the students of the group are already
//           busy at that day, slot and week, anywhere in the term; 409 a
//           session's room is not of its type, or its instructor is not on the
//           offering's roster in the right category; 409 the template changed
//           since it was loaded. The message says which. Nothing is saved.
export async function saveTemplate(template, sessions) {
  const week = Object.fromEntries(DAYS.map((day) => [dayField(day), Array.from({ length: 5 }, () => ({ everyWeek: null, oddWeeks: null, evenWeeks: null }))]))
  for (const session of sessions) {
    const field = Object.keys(PATTERN_FIELDS).find((key) => PATTERN_FIELDS[key] === session.weekPattern)
    week[dayField(DAYS.find((day) => day.key === session.day))][session.slot - 1][field] = toServerMeeting(session)
  }
  await apiClient.patch(`${PATHS[template.kind]}/${template.id}`, week)
  return getTemplate(template.kind, template.id)
}

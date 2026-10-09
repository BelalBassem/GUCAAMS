import { majorCode } from '../utils/formatters.js'
import { TEMPLATE_KINDS, groupLabel } from '../utils/templates.js'
import { DAYS, SESSION_TYPES, WEEK_PATTERNS } from '../utils/timetable.js'
import apiClient from './apiClient.js'
import { getOfferings, getTerms } from './offeringService.js'
import { getRooms, roomLocation } from './roomService.js'

// Contract status for every function in this file: agreed with Belal, from his
// handoffs of 8 Oct 2026, read from server/controllers/generatedScheduleTemplateService.js
// and server/config/generatedTimetable.js. Every function calls the server.
// The template endpoints are for coordinators only.
//
// Schedules are generated, not built by hand. For a cohort (a term, a major
// and a semester) the server first creates one lecture template per lecture
// group, then one tutorial template per tutorial number of each group, which
// holds that tutorial group's tutorials and labs together. A template is a
// week of six days and five slots; a cell holds one weekly meeting, or an
// odd-week and an even-week one. Generating, editing and deleting are allowed
// in the active term only (409, code ACTIVE_TERM_REQUIRED); other terms can be
// read. Assigning students to a cohort (groupAssignmentService.js) publishes
// its templates, and a published template can't be changed (409, code
// SCHEDULE_PUBLISHED).
//
//   session (one meeting, as WeeklyTimetable draws it):
//     { id, day ('SAT'), slot (1-5), weekPattern, type ('LECTURE' | 'TUTORIAL' | 'LAB'),
//       offeringId, code, name,      the course
//       group ('L1', 'T3', 'P3'), groupNumber, tutorialNumber, labNumber (same subgroup as tutorialNumber),
//       roomId, room (its location),
//       instructor: { userId, name, email, instructorType } }
//   template:
//     { id, kind (TEMPLATE_KINDS),
//       termId, majorId, semester, groupNumber, tutorialNumber (null for a lecture template),
//       plannedStudents,   seats the group is planned for; nobody is assigned yet
//       capacity,          the most a lecture group, or a tutorial group, is planned for
//       updatedAt,
//       published,         students were assigned to the cohort at some point; it can't be changed
//       sessions: [session],   its own meetings, which it can change: the lectures of a lecture
//                              template, the tutorials and labs of a tutorial template
//       lectures: [session] }  for a tutorial template, the lectures of its group, which belong to
//                              the lecture template; with `sessions` they are the final timetable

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

export const toServerCohort = ({ termId, majorId, semester }) => ({ academicTermId: termId, majorId, semesterNumber: Number(semester) })

// [{ slot, start, end }] from the server's [{ slot, startTime, endTime }].
const toSlots = (slots) => slots.map((slot) => ({ slot: slot.slot, start: slot.startTime, end: slot.endTime }))

// What turns the ids of a meeting into names: the rooms, and the term's course
// offerings with their instructor rosters (GET /offerings?termId=, which
// coordinators may read).
// Returns:  { rooms: [room], offerings: Map(offering id -> offering) }
async function getLookups(termId) {
  const [rooms, { offerings }] = await Promise.all([getRooms(), getOfferings(termId)])
  return { rooms, offerings: new Map(offerings.map((offering) => [offering.id, offering])) }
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
        const course = lookups.offerings.get(offeringId)?.course
        sessions.push({
          id: `${meeting.componentType}-${day.key}-${index + 1}-${weekPattern}`,
          day: day.key,
          slot: index + 1,
          weekPattern,
          type: meeting.componentType,
          offeringId,
          code: course?.code ?? 'Unknown course',
          name: course?.name ?? '',
          group: groupLabel(meeting.componentType, groupNumber, tutorialNumber),
          groupNumber,
          tutorialNumber,
          labNumber: tutorialNumber,
          roomId: String(meeting.room),
          room: roomLocation(meeting.room, lookups.rooms),
          instructor: meeting.instructor,
        })
      }
    }
  }
  return sessions
}

// `combinedSchedule` is the complete week of a tutorial template: the lectures
// of its group merged with its own tutorials and labs.
function toTemplate(kind, template, combinedSchedule, capacities, lookups) {
  const tutorial = kind === TEMPLATE_KINDS.TUTORIAL
  return {
    id: String(template._id),
    kind,
    termId: String(template.academicTerm),
    majorId: String(template.major),
    semester: template.semesterNumber,
    groupNumber: template.groupNumber,
    tutorialNumber: template.tutorialNumber ?? null,
    plannedStudents: template.plannedStudentCount,
    capacity: capacities[tutorial ? SESSION_TYPES.TUTORIAL : SESSION_TYPES.LECTURE],
    updatedAt: template.updatedAt,
    published: template.publicationStatus === 'published',
    generationPolicy: template.generationPolicy ?? null,
    sessions: toSessions(template, template, lookups),
    lectures: tutorial ? toSessions(combinedSchedule, template, lookups).filter((session) => session.type === SESSION_TYPES.LECTURE) : [],
  }
}

// The terms schedules can be read for; only the active one can be changed. Returns { terms }.
export { getTerms }

// GET /majors   (Administrator and Coordinator)
// The majors a cohort can be chosen from.
// Server:   { majors: [{ _id, name, faculty }] }
// Returns:  { majors: [{ id, name, code ('CSEN') }] }, by code
export async function getCohortMajors() {
  const { data } = await apiClient.get('/majors')
  const majors = data.majors.map((major) => ({ id: String(major._id), name: major.name, code: majorCode(major.name) }))
  return { majors: majors.sort((a, b) => a.code.localeCompare(b.code)) }
}

// GET /lecture-schedule-templates?academicTermId=&majorId=&semesterNumber=
// GET /tutorial-schedule-templates?academicTermId=&majorId=&semesterNumber=
// The generated templates of one cohort (reqs 28, 29); all three parameters are
// required. Also reads GET /rooms and GET /offerings?termId= for the names.
// Takes:    { termId, majorId, semester }
// Server:   { templates: [{ _id, academicTerm, major, semesterNumber, groupNumber, tutorialNumber?,
//             plannedStudentCount, saturday ... thursday: [{ everyWeek, oddWeeks, evenWeeks }] x 5,
//             combinedSchedule? (tutorial templates: the same week with the group's lectures merged in), updatedAt }],
//             capacities: { LECTURE, TUTORIAL, LAB }, slots: [{ slot, startTime, endTime }] }, by group and tutorial number.
//           A meeting is { courseOffering (id), componentType, instructor: { userId, name, email, instructorType }, room (id) }.
// Returns:  { lectures: [template], tutorials: [template], capacities, slots: [{ slot, start, end }] }
// Errors:   400 the cohort is not valid
export async function getCohortTemplates(cohort) {
  const params = toServerCohort(cohort)
  const [lectures, tutorials, lookups] = await Promise.all([
    apiClient.get(PATHS[TEMPLATE_KINDS.LECTURE], { params }),
    apiClient.get(PATHS[TEMPLATE_KINDS.TUTORIAL], { params }),
    getLookups(cohort.termId),
  ])
  return {
    lectures: lectures.data.templates.map((template) => toTemplate(TEMPLATE_KINDS.LECTURE, template, null, lectures.data.capacities, lookups)),
    tutorials: tutorials.data.templates.map((template) => toTemplate(TEMPLATE_KINDS.TUTORIAL, template, template.combinedSchedule, tutorials.data.capacities, lookups)),
    capacities: lectures.data.capacities,
    slots: toSlots(lectures.data.slots),
    dayOffSummary: tutorials.data.dayOffSummary ?? lectures.data.dayOffSummary ?? null,
  }
}

// POST /lecture-schedule-templates/generate
// POST /tutorial-schedule-templates/generate
// Generates and saves the templates of a cohort (req 28): all of them, or none.
// Lectures come first, so they can be reviewed and changed; tutorials and labs
// are then fitted around the saved lectures.
// Takes:    the kind, and { termId, majorId, semester }
// Request:  { academicTermId, majorId, semesterNumber }
// Server:   201 { templates, studentCount, groupCount, subgroupCount, capacities, slots }
// Returns:  { templateCount, studentCount (active students of the major and semester, both types),
//             groupCount (lecture groups), subgroupCount (tutorial numbers over all groups; 0 for lectures) }
// Errors:   409 with a code: ACTIVE_TERM_REQUIRED the term is not the active one;
//           TEMPLATES_EXIST the cohort already has them (they are edited, or the
//           cohort's schedules deleted, before generating again); LECTURES_REQUIRED
//           tutorials were asked for before lectures. Also 409 when no published
//           offering or no active student matches, a course has no instructor
//           of the category a part needs, no room of that type exists, or no
//           collision-free timetable could be found; 404 the term or major
//           doesn't exist. The message says which.
export async function generateTemplates(kind, cohort) {
  const { data } = await apiClient.post(`${PATHS[kind]}/generate`, toServerCohort(cohort))
  return { templateCount: data.templates.length, studentCount: data.studentCount, groupCount: data.groupCount, subgroupCount: data.subgroupCount,
    dayOffSummary: data.dayOffSummary ?? null, warnings: data.warnings ?? [] }
}

// DELETE /lecture-schedule-templates/cohort?academicTermId=&majorId=&semesterNumber=
// Deletes every lecture and tutorial template of a cohort, so its schedules
// can be generated again. No request body.
// Takes:    { termId, majorId, semester }
// Server:   { deletedLectureTemplates, deletedTutorialTemplates }; both 0 for a cohort with none
// Returns:  { lectures, tutorials }   how many of each were deleted
// Errors:   409 STUDENT_SCHEDULE_REFERENCED students are assigned to the cohort (unassign
//           them first), nothing is deleted; 409 ACTIVE_TERM_REQUIRED
export async function deleteCohortTemplates(cohort) {
  const { data } = await apiClient.delete(`${PATHS[TEMPLATE_KINDS.LECTURE]}/cohort`, { params: toServerCohort(cohort) })
  return { lectures: data.deletedLectureTemplates, tutorials: data.deletedTutorialTemplates }
}

// GET /lecture-schedule-templates/:id
// GET /tutorial-schedule-templates/:id
// One template with what the editor needs (reqs 28, 29).
// Server:   { template, combinedSchedule, capacities, slots }. The template's own days hold only what it can
//           change; combinedSchedule is the complete week (see toTemplate).
// Returns:  a template, plus
//   slots: [{ slot, start, end }]
//   rooms: [room]          every room; a session is held in one of its own type
//   rosters: { offeringId: [instructor] }   each course's roster, with the linked userId; a session
//                          is taught by one of the category of its type
//   hasTutorials           for a lecture template: the cohort's tutorial templates exist (read from the
//                          tutorial list), and they were fitted around these lectures
// Errors:   404
export async function getTemplate(kind, id) {
  const { data } = await apiClient.get(`${PATHS[kind]}/${id}`)
  const { academicTerm, major, semesterNumber } = data.template
  const [lookups, tutorials] = await Promise.all([
    getLookups(String(academicTerm)),
    kind === TEMPLATE_KINDS.LECTURE ? apiClient.get(PATHS[TEMPLATE_KINDS.TUTORIAL], { params: { academicTermId: String(academicTerm), majorId: String(major), semesterNumber } }) : null,
  ])
  return {
    ...toTemplate(kind, data.template, data.combinedSchedule, data.capacities, lookups),
    hasTutorials: Boolean(tutorials?.data.templates.length),
    slots: toSlots(data.slots),
    rooms: lookups.rooms,
    rosters: Object.fromEntries(
      [...lookups.offerings].map(([offeringId, offering]) => [
        offeringId,
        offering.instructors.map((instructor) => ({ userId: instructor.userId, name: instructor.name, email: instructor.email, instructorType: instructor.type })),
      ]),
    ),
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

// The week as the server stores it: five cells for each day.
function toServerWeek(sessions) {
  const week = Object.fromEntries(DAYS.map((day) => [dayField(day), Array.from({ length: 5 }, () => ({ everyWeek: null, oddWeeks: null, evenWeeks: null }))]))
  for (const session of sessions) {
    const field = Object.keys(PATTERN_FIELDS).find((key) => PATTERN_FIELDS[key] === session.weekPattern)
    week[dayField(DAYS.find((day) => day.key === session.day))][session.slot - 1][field] = toServerMeeting(session)
  }
  return week
}

// PATCH /lecture-schedule-templates/:id
// PATCH /tutorial-schedule-templates/:id
// Saves a template's week (req 29): sessions moved to another day, slot or
// week, or given another room or instructor. Every course keeps the number of
// weekly and alternating sessions its hours call for. Only the days that
// changed are sent, each whole; a tutorial template sends its tutorials and
// labs only, never the lectures of its combined schedule.
// Takes:    the template as loaded, and its own sessions as they now are
// Request:  { saturday ... thursday: [{ everyWeek, oddWeeks, evenWeeks }] x 5 }, each a meeting or null;
//           at least one day
// Server:   { template }, with combinedSchedule for a tutorial template
// Returns:  the template (as getTemplate)
// Errors:   409 ACTIVE_TERM_REQUIRED; 409 SCHEDULE_PUBLISHED; 409 an instructor, a room or the students
//           of the group are already busy at that day, slot and week, anywhere
//           in the term; 409 a session's room is not of its type, or its
//           instructor is not on the offering's roster in the right category;
//           409 the template changed since it was loaded. The message says
//           which. Nothing is saved.
export async function saveTemplate(template, sessions) {
  const before = toServerWeek(template.sessions)
  const changed = Object.entries(toServerWeek(sessions)).filter(([day, cells]) => JSON.stringify(cells) !== JSON.stringify(before[day]))
  await apiClient.patch(`${PATHS[template.kind]}/${template.id}`, Object.fromEntries(changed))
  return getTemplate(template.kind, template.id)
}

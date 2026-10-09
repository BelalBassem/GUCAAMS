import { ROLES, STUDENT_TYPES } from '../utils/roles.js'
import { ADVISING_STATUS, NORMAL_STATUS } from '../utils/statuses.js'
import { SESSION_TYPES, WEEK_PATTERNS, dayKey } from '../utils/timetable.js'
import { groupLabel } from '../utils/templates.js'
import apiClient, { readSession } from './apiClient.js'
import { toStatus } from './authService.js'
import { getTerms } from './offeringService.js'
import { getRooms, roomLocation } from './roomService.js'

// Contract status for every function in this file: agreed with Mariam (read
// from server/controllers/scheduleController.js). Every function calls the
// server. A schedule belongs to the active term.
//
//   schedule:
//     { available,   false while there is nothing the viewer may see; `sessions` and `courses` are then empty
//       processed,   true once the schedule is processed; download and print (req 49) are offered only then
//       status,      Schedule Assigned / No Schedule Yet for normal students; Not Started for advising students
//       term,        { id, name ('Winter 2026') }, or null when no term is active
//       group,       the assigned lecture group, or null when absent
//       updatedAt,   null: the server does not send it
//       sessions: [{ id, day ('SAT'...'THU'), slot (1-5), weekPattern, code, name, type ('LECTURE' | 'TUTORIAL' | 'LAB'), room,
//                    group, groupNumber, tutorialNumber, labNumber, instructors }], missing numbers are null
//       courses: [{ code, name,
//                   creditHours,    null when the server sent the timetable only
//                   type,           null: not sent
//                   instructors }], null: not sent
//     }
//
// Generated timetables nest meetings inside slots; legacy timetables use flat slots.

const PROCESSED = 'processed'

// Server:   [{ courseCode, courseName, slots: [{ meetings: [{ type, day, slot, room, weekPattern }] }] }]
// A group saved before slots were introduced has no slot and cannot be placed.
function toSessions(timetable = [], { rooms = [], groupNumber: assignedGroup = null, tutorialNumber: assignedTutorial = null, labNumber: assignedLab = null } = {}) {
  return timetable.flatMap((course) =>
    (course.slots?.flatMap((slot) => slot.meetings ?? [slot]) ?? course.meetings ?? [])
      .filter((slot) => slot.day && slot.slot)
      .map((slot) => {
        const type = slot.type.toUpperCase()
        const day = dayKey(slot.day.charAt(0).toUpperCase() + slot.day.slice(1))
        const groupNumber = type === SESSION_TYPES.LECTURE ? slot.groupNumber ?? assignedGroup : assignedGroup
        const tutorialNumber = slot.tutorialNumber ?? assignedTutorial ?? (type === SESSION_TYPES.TUTORIAL ? slot.groupNumber : null) ?? null
        const labNumber = slot.labNumber ?? (type === SESSION_TYPES.LAB ? slot.tutorialNumber : null) ?? assignedLab ?? assignedTutorial ?? (type === SESSION_TYPES.LAB ? slot.groupNumber : null) ?? null
        const group = groupLabel(type, groupNumber, type === SESSION_TYPES.LAB ? labNumber : tutorialNumber)
        const weekPattern = slot.weekPattern ?? WEEK_PATTERNS.EVERY_WEEK
        return {
          id: `${day}-${slot.slot}-${course.courseCode}-${type}-${weekPattern}-${group ?? ''}`,
          day,
          slot: slot.slot,
          weekPattern,
          code: course.courseCode,
          name: course.courseName,
          type,
          group,
          groupNumber,
          tutorialNumber,
          labNumber,
          roomId: slot.room?._id ?? slot.room,
          room: roomLocation(slot.room, rooms),
          instructors: slot.instructors ?? (slot.instructor ? [slot.instructor] : []),
        }
      }),
  )
}

const toCourses = (timetable = []) => timetable.map((course) => ({ code: course.courseCode, name: course.courseName, creditHours: null, type: null, instructors: null }))

// The server answers 404 when there is no active term, or no schedule the
// viewer may see in it. Both mean "nothing to show yet".
const orNothing = (request) => request.then(({ data }) => data).catch((error) => (error.status === 404 ? null : Promise.reject(error)))

async function getActiveTerm() {
  const { terms } = await getTerms()
  const term = terms.find((item) => item.active)
  return term ? { id: term.id, name: term.name } : null
}

function toSchedule({ term, view, advising, courses, rooms = [], assignment }) {
  if (!view) {
    return { available: false, processed: false, status: advising ? ADVISING_STATUS.NOT_STARTED : NORMAL_STATUS.NO_SCHEDULE_YET, term, group: null, updatedAt: null, sessions: [], courses: [] }
  }
  const processed = view.status === PROCESSED
  const currentAssignment = assignment?.term?.id === term?.id ? assignment : null
  const groupNumber = view.student?.studyGroupNumber ?? view.student?.groupNumber ?? currentAssignment?.groupNumber ?? currentAssignment?.studyGroupNumber ?? null
  const tutorialNumber = view.student?.tutorialNumber ?? currentAssignment?.tutorialNumber ?? null
  return {
    available: true,
    processed,
    status: advising ? ADVISING_STATUS.NOT_STARTED : NORMAL_STATUS.SCHEDULE_ASSIGNED,
    term,
    group: groupNumber == null ? null : String(groupNumber),
    updatedAt: null,
    sessions: toSessions(view.timetable, { rooms, groupNumber, tutorialNumber, labNumber: view.student?.labNumber }),
    courses: courses ?? toCourses(view.timetable),
  }
}

// GET /schedule/view/:studentId   (the signed-in student's own User id)
// GET /schedule/my-courses
// The signed-in student's weekly schedule and registered courses for the
// active term (reqs 31, 32, 33). A normal student sees their assigned schedule.
// Advising workflow labels remain Not Started until advising scheduling is implemented.
// Server:   view:       { student, timetable, status? }
//           my-courses: { totalCreditHours, courses: [{ courseId, code, name, creditHours, details }] }
// Returns:  schedule
export async function getMySchedule() {
  const user = readSession()?.user
  const [term, view, registered] = await Promise.all([
    getActiveTerm(),
    orNothing(apiClient.get(`/schedule/view/${user.id}`)),
    orNothing(apiClient.get('/schedule/my-courses')),
  ])
  const courses = registered?.courses.map((course) => ({ code: course.code, name: course.name, creditHours: course.creditHours, type: null, instructors: null }))
  const rooms = view ? await getRooms() : []
  return toSchedule({ term, view, advising: user.role === ROLES.ADVISING_STUDENT, courses, rooms })
}

const sameWeek = (a, b) => {
  const signature = (session) => `${session.day}|${session.slot}|${session.code}|${session.type}|${session.room}`
  const own = new Set(a.map(signature))
  return a.length === b.length && b.every((session) => own.has(signature(session)))
}

// GET /schedule/swap-eligible-groups   (normal students only)
// Published groups in the active term whose course codes exactly match the
// signed-in student's, each with its weekly schedule (req 34). The server
// sends the student's group number in their schedule view. Their own group
// is excluded; older responses fall back to comparing the weekly sessions.
// Server:   { eligibleGroups: [{ studyGroupNumber, schedule: [same as a timetable] }] }
// Returns:  { groups: [{ group ('9'), sessions }], ownGroup ('7'), or null when it can't be told apart }
export async function getEligibleSwapGroups() {
  const user = readSession()?.user
  const [eligible, view] = await Promise.all([orNothing(apiClient.get('/schedule/swap-eligible-groups')), orNothing(apiClient.get(`/schedule/view/${user.id}`))])
  const rooms = view || eligible?.eligibleGroups?.length ? await getRooms() : []
  const all = (eligible?.eligibleGroups ?? []).map((group) => ({ group: String(group.studyGroupNumber), sessions: toSessions(group.schedule, { rooms, groupNumber: group.studyGroupNumber, tutorialNumber: group.tutorialNumber, labNumber: group.labNumber }) }))
  const ownGroup = view?.student?.studyGroupNumber
  if (ownGroup != null) return { groups: all.filter((group) => group.group !== String(ownGroup)), ownGroup: String(ownGroup) }
  const mine = toSessions(view?.timetable, { rooms })
  const own = all.filter((group) => sameWeek(group.sessions, mine))
  if (own.length !== 1) return { groups: all, ownGroup: null }
  return { groups: all.filter((group) => group !== own[0]), ownGroup: own[0].group }
}

// GET /schedule/view/:studentId   (User id)
// A student's schedule as authorized staff see it (req 31).
// Takes:    the student, { id, studentType, schedule? }, using assignment numbers only for the active term
// Returns:  schedule, plus
//   visibleToStudent,   true for an assigned normal schedule; advising schedules follow review/processing visibility
//   updatedBy,          null: the server does not send it
// Errors:   403 when the server refuses the viewer's access
export async function getStudentSchedule(student) {
  const [term, view] = await Promise.all([getActiveTerm(), orNothing(apiClient.get(`/schedule/view/${student.id}`))])
  const rooms = view ? await getRooms() : []
  const advising = student.studentType === STUDENT_TYPES.ADVISING
  const schedule = toSchedule({ term, view, advising, rooms, assignment: student.schedule })
  const visibleToStudent = schedule.available && (!advising || schedule.processed || toStatus(view.status) === ADVISING_STATUS.READY_FOR_STUDENT_REVIEW)
  return { ...schedule, visibleToStudent, updatedBy: null }
}

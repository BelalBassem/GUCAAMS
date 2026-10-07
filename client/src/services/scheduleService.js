import { ROLES, STUDENT_TYPES } from '../utils/roles.js'
import { ADVISING_STATUS, NORMAL_STATUS } from '../utils/statuses.js'
import { WEEK_PATTERNS, dayKey } from '../utils/timetable.js'
import apiClient, { readSession } from './apiClient.js'
import { toStatus } from './authService.js'
import { getTerms } from './offeringService.js'

// Contract status for every function in this file: agreed with Mariam (read
// from server/controllers/scheduleController.js). Every function calls the
// server. A schedule belongs to the active term.
//
//   schedule:
//     { available,   false while there is nothing the viewer may see; `sessions` and `courses` are then empty
//       processed,   true once the schedule is processed; download and print (req 49) are offered only then
//       status,      workflow status (utils/statuses.js), or null for a normal student with no schedule
//       term,        { id, name ('Winter 2026') }, or null when no term is active
//       group,       null: the server does not send the study group
//       updatedAt,   null: the server does not send it
//       sessions: [{ id, day ('SAT'...'THU'), slot (1-5), weekPattern, code, name, type ('LECTURE' | 'TUTORIAL' | 'LAB'), room,
//                    group }],   group is null: the server does not send group numbers
//       courses: [{ code, name,
//                   creditHours,    null when the server sent the timetable only
//                   type,           null: not sent
//                   instructors }], null: not sent
//     }
//
// The server sends the first meeting of each lecture, tutorial and lab group only.

const PROCESSED = 'processed'

// Server:   [{ courseCode, courseName, slots: [{ type ('lecture'), day ('Saturday'), slot, room, weekPattern }] }]
// A group saved before slots were introduced has no slot and cannot be placed.
function toSessions(timetable = []) {
  return timetable.flatMap((course) =>
    course.slots
      .filter((slot) => slot.day && slot.slot)
      .map((slot) => {
        const type = slot.type.toUpperCase()
        const day = dayKey(slot.day)
        return {
          id: `${day}-${slot.slot}-${course.courseCode}-${type}`,
          day,
          slot: slot.slot,
          weekPattern: slot.weekPattern ?? WEEK_PATTERNS.EVERY_WEEK,
          code: course.courseCode,
          name: course.courseName,
          type,
          group: null,
          room: slot.room,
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

function toSchedule({ term, view, advising, courses }) {
  if (!view) {
    return { available: false, processed: false, status: advising ? ADVISING_STATUS.NOT_STARTED : null, term, group: null, updatedAt: null, sessions: [], courses: [] }
  }
  const processed = view.status === PROCESSED
  return {
    available: true,
    processed,
    status: advising ? toStatus(view.status) : NORMAL_STATUS.SCHEDULE_ASSIGNED,
    term,
    group: null,
    updatedAt: null,
    sessions: toSessions(view.timetable),
    courses: courses ?? toCourses(view.timetable),
  }
}

// GET /schedule/view/:studentId   (the signed-in student's own User id)
// GET /schedule/my-courses
// The signed-in student's weekly schedule and registered courses for the
// active term (reqs 31, 32, 33). A normal student sees a processed schedule;
// an advising student also sees one that is Ready for Student Review.
// Server:   view:       { student, status, timetable }
//           my-courses: { totalCreditHours, courses: [{ courseId, code, name, creditHours, details }] }, processed schedules only
// Returns:  schedule
export async function getMySchedule() {
  const user = readSession()?.user
  const [term, view, registered] = await Promise.all([
    getActiveTerm(),
    orNothing(apiClient.get(`/schedule/view/${user.id}`)),
    orNothing(apiClient.get('/schedule/my-courses')),
  ])
  const courses = registered?.courses.map((course) => ({ code: course.code, name: course.name, creditHours: course.creditHours, type: null, instructors: null }))
  return toSchedule({ term, view, advising: user.role === ROLES.ADVISING_STUDENT, courses })
}

const sameWeek = (a, b) => {
  const signature = (session) => `${session.day}|${session.slot}|${session.code}|${session.type}|${session.room}`
  const own = new Set(a.map(signature))
  return a.length === b.length && b.every((session) => own.has(signature(session)))
}

// GET /schedule/swap-eligible-groups   (normal students only)
// Published groups in the active term whose course codes exactly match the
// signed-in student's, each with its weekly schedule (req 34). The server
// lists the student's own group too; it is the one whose week is the same as
// the student's, and it is taken out of `groups`.
// Server:   { eligibleGroups: [{ studyGroupNumber, schedule: [same as a timetable] }] }
// Returns:  { groups: [{ group ('9'), sessions }], ownGroup ('7'), or null when it can't be told apart }
export async function getEligibleSwapGroups() {
  const user = readSession()?.user
  const [eligible, view] = await Promise.all([orNothing(apiClient.get('/schedule/swap-eligible-groups')), orNothing(apiClient.get(`/schedule/view/${user.id}`))])
  const all = (eligible?.eligibleGroups ?? []).map((group) => ({ group: String(group.studyGroupNumber), sessions: toSessions(group.schedule) }))
  const mine = toSessions(view?.timetable)
  const own = all.filter((group) => sameWeek(group.sessions, mine))
  if (own.length !== 1) return { groups: all, ownGroup: null }
  return { groups: all.filter((group) => group !== own[0]), ownGroup: own[0].group }
}

// GET /schedule/view/:studentId   (User id)
// A student's schedule as staff see it (req 31). Administrators may read any
// student's; advisors and coordinators an advising student's only.
// Takes:    the student, { id, studentType }
// Returns:  schedule, plus
//   visibleToStudent,   false while the student can't see it yet (a draft)
//   updatedBy,          null: the server does not send it
// Errors:   403 an advisor or a coordinator asking for a normal student's schedule
export async function getStudentSchedule(student) {
  const [term, view] = await Promise.all([getActiveTerm(), orNothing(apiClient.get(`/schedule/view/${student.id}`))])
  const schedule = toSchedule({ term, view, advising: student.studentType === STUDENT_TYPES.ADVISING })
  return { ...schedule, visibleToStudent: schedule.processed || schedule.status === ADVISING_STATUS.READY_FOR_STUDENT_REVIEW, updatedBy: null }
}

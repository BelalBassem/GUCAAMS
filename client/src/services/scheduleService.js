import { ROLES, STUDENT_TYPES } from '../utils/roles.js'
import { ADVISING_STATUS, NORMAL_STATUS } from '../utils/statuses.js'
import { SLOTS } from '../utils/timetable.js'
import { toScheduleSession, toScheduleSessions as toSessions } from '../utils/scheduleAdapters.js'
import apiClient, { ApiError, readSession } from './apiClient.js'
import { toStatus } from './authService.js'
import { getTerms } from './offeringService.js'
import { getRooms } from './roomService.js'

// Contract status for every function in this file: agreed with Mariam (read
// from server/controllers/scheduleController.js). Every function calls the
// server. A schedule belongs to the active term.
//
//   schedule:
//     { available,   false while there is nothing the viewer may see; `sessions` and `courses` are then empty
//       processed,   reserved for authoritative advising processing
//       exportable,  true for an assigned normal schedule; controls download and print
//       status,      Schedule Assigned / No Schedule Yet for normal students; Not Started for advising students
//       term,        { id, name ('Winter 2026') }, or null when no term is active
//       group,       the assigned lecture group, or null when absent
//       groupNumber, tutorialNumber, slots, updatedAt: assignment identity and timetable metadata
//       sessions: [{ id, day ('SAT'...'THU'), slot (1-5), weekPattern, code, name, type ('LECTURE' | 'TUTORIAL' | 'LAB'), room,
//                    group, groupNumber, tutorialNumber, labNumber, instructors }], missing numbers are null
//       courses: [{ id, code, name, creditHours, type, instructors }]
//     }
//
// Generated timetables nest meetings inside slots; legacy timetables use flat slots.

const PROCESSED = 'processed'

// Server:   [{ courseCode, courseName, slots: [{ meetings: [{ type, day, slot, room, weekPattern }] }] }]
// A group saved before slots were introduced has no slot and cannot be placed.
const toCourses = (timetable = []) => [...new Map(timetable.map((course) => {
  const id = String(course.courseId ?? course.courseCode)
  return [id, { id, code: course.courseCode, name: course.courseName,
    creditHours: course.creditHours ?? null, type: course.courseType?.toUpperCase() ?? null, instructors: null }]
})).values()]

// The server answers 404 when there is no active term, or no schedule the
// viewer may see in it. Both mean "nothing to show yet".
const orNothing = (request) => request.then(({ data }) => data).catch((error) => (error.status === 404 ? null : Promise.reject(error)))

async function getActiveTerm() {
  const { terms } = await getTerms()
  const term = terms.find((item) => item.active)
  return term ? { id: term.id, name: term.name, teachingStart: term.teachingStart, teachingEnd: term.teachingEnd } : null
}

function toSchedule({ term, view, advising, courses, rooms = [], assignment }) {
  if (!view) {
    return { available: false, processed: false, exportable: false, status: advising ? ADVISING_STATUS.NOT_STARTED : NORMAL_STATUS.NO_SCHEDULE_YET, term, group: null, groupNumber: null, tutorialNumber: null, slots: SLOTS, updatedAt: null, sessions: [], courses: [] }
  }
  const processed = view.processed === true || view.status === PROCESSED
  const currentAssignment = assignment?.term?.id === term?.id ? assignment : null
  const groupNumber = view.student?.studyGroupNumber ?? view.student?.groupNumber ?? currentAssignment?.groupNumber ?? currentAssignment?.studyGroupNumber ?? null
  const tutorialNumber = view.student?.tutorialNumber ?? currentAssignment?.tutorialNumber ?? null
  return {
    available: true,
    processed,
    exportable: view.exportable === true,
    status: advising ? toStatus(view.status) ?? ADVISING_STATUS.NOT_STARTED : NORMAL_STATUS.SCHEDULE_ASSIGNED,
    term: term && view.term?.id === term.id ? { ...term, ...view.term } : view.term ?? term,
    group: groupNumber == null ? null : String(groupNumber),
    groupNumber, tutorialNumber,
    slots: view.slots ?? SLOTS,
    updatedAt: view.updatedAt ?? null,
    sessions: toSessions(view.timetable, { rooms, groupNumber, tutorialNumber, labNumber: view.student?.labNumber }),
    courses: courses ?? toCourses(view.timetable),
  }
}

// GET /schedule/view/:studentId   (the signed-in student's own User id)
// GET /schedule/my-courses
// The signed-in student's weekly schedule and registered courses for the
// active term (reqs 31, 32, 33). A normal student sees their assigned schedule.
// Advising schedules are visible once shared for review or processed.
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
  const courses = registered?.courses.map((course) => ({ id: String(course.courseId), code: course.code, name: course.name, creditHours: course.creditHours, type: course.type?.toUpperCase() ?? null, instructors: null }))
  const rooms = view ? await getRooms() : []
  return toSchedule({ term, view, advising: user.role === ROLES.ADVISING_STUDENT, courses, rooms })
}

// My Courses depends only on the authorized course reader. A room-directory or
// timetable error must not hide an otherwise successful registration response.
export async function getMyRegisteredCourses() {
  const registered = await orNothing(apiClient.get('/schedule/my-courses'))
  const advising = readSession()?.user?.role === ROLES.ADVISING_STUDENT
  if (!registered) return toSchedule({ term: null, view: null, advising })
  const courses = registered.courses.map((course) => ({ id: String(course.courseId), code: course.code, name: course.name,
    creditHours: course.creditHours, type: course.type?.toUpperCase() ?? null, instructors: null }))
  const timetable = registered.courses.map((course) => ({ ...course,
    slots: Object.entries(course.details ?? {}).flatMap(([type, groups]) => groups.map((group) => ({
      meetings: (group.meetings ?? []).map((meeting) => ({ ...meeting, type })),
    }))),
  }))
  return toSchedule({ term: registered.academicTerm ?? { id: null, name: registered.term }, advising, courses,
    view: { timetable, status: registered.status, processed: registered.processed, updatedAt: registered.updatedAt } })
}

export async function getMyCourseTimetable(course) {
  const { data } = await apiClient.get(`/schedule/my-courses/${course.id}/timetable`)
  return { slots: data.slots, sessions: data.sessions.map((session) => toScheduleSession(session, course)) }
}

// GET /schedule/swap-eligible-groups   (normal students only)
// Published groups in the active term whose course codes exactly match the
// signed-in student's, each with its weekly schedule (req 34). The server
// returns each lecture/tutorial pair separately, excluding only the assigned pair.
// Server: { currentAssignment, eligibleGroups: [{ id, groupNumber, studyGroupNumber,
//           tutorialNumber, schedule: [same as a timetable] }] }
// Returns: { groups: [{ id, groupNumber, tutorialNumber, sessions }], ownGroup: { groupNumber, tutorialNumber } | null }
export async function getEligibleSwapGroups() {
  const user = readSession()?.user
  const [eligible, view] = await Promise.all([orNothing(apiClient.get('/schedule/swap-eligible-groups')), orNothing(apiClient.get(`/schedule/view/${user.id}`))])
  const rooms = view || eligible?.eligibleGroups?.length ? await getRooms() : []
  const ownGroup = eligible?.currentAssignment ?? (view ? { groupNumber: view.student.groupNumber ?? view.student.studyGroupNumber, tutorialNumber: view.student.tutorialNumber } : null)
  const groups = (eligible?.eligibleGroups ?? []).map((group) => {
    const groupNumber = group.groupNumber ?? group.studyGroupNumber
    return { id: String(group.id ?? `${groupNumber}:${group.tutorialNumber}`), groupNumber, tutorialNumber: group.tutorialNumber,
      sessions: toSessions(group.schedule, { rooms, groupNumber, tutorialNumber: group.tutorialNumber }) }
  }).filter((group) => !ownGroup || group.groupNumber !== ownGroup.groupNumber || group.tutorialNumber !== ownGroup.tutorialNumber)
  return { groups, ownGroup }
}

// GET /schedule/download (students, own schedule). Assigned normal schedules
// export immediately. Advising export awaits authoritative processing.
export async function downloadMySchedulePdf() {
  try {
    const { data } = await apiClient.get('/schedule/download', { responseType: 'blob' })
    return data
  } catch (error) {
    const body = error.cause?.response?.data
    if (body instanceof Blob) {
      const message = await body.text().then((text) => JSON.parse(text).error).catch(() => null)
      if (message) throw new ApiError({ message, status: error.status, cause: error.cause })
    }
    throw error
  }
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

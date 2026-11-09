import { recordActivity } from './activity.js'
import { COURSES, GROUPS, PASSED, courseById, groupById, withSeats } from './advisingCourses.js'
import { approvedExtraHours, creditAllowance, extraHoursBlockers } from './extraHours.js'
import { actor, mockStudent, nextId, now, refuse } from './mockServer.js'
import { pendingSlotChanges } from './slotChanges.js'

// Fake advising schedules (services/builderService.js). One schedule per
// student in the active term. Rules (62-82): edits only while Draft; every
// change carries the version it was made on; seats are taken and released
// with each slot; no overlapping slots; mandatory courses stay in; hours stay
// within allowance + approved extra hours.

const TERM = { _id: 'term-w26', name: 'Winter 2026' }
const TYPES = ['LECTURE', 'TUTORIAL', 'LAB']
const EDITABLE = ['DRAFT', 'REOPENED']
const PROCESSABLE = ['READY_FOR_STUDENT_REVIEW', 'READY_TO_PROCESS', 'DEFERRED_TO_NEXT_INSTALLMENT']
const BACHELOR_HUMA = ['c-germ401', 'c-huma601', 'c-huma602', 'c-huma690']
const BACHELOR_ONLY = [...BACHELOR_HUMA, 'c-bach001']

// The courses a student must take this term, with why (61). An approved
// removal request takes a course off (dropMandatory).
const MANDATORY = {}
const mandatoryOf = (studentId) => (MANDATORY[studentId] ??= [
  { courseId: 'c-csen301', reason: 'Failed in Winter 2025' },
  { courseId: 'c-math301', reason: 'Not attended yet (semester 3)' },
])

// components: { LECTURE: groupId | null, ... } for the components the course has.
const entry = (courseId, components = {}, extra = {}) => ({
  courseId,
  components: Object.fromEntries(Object.keys(GROUPS[courseId] ?? {}).map((type) => [type, components[type] ?? null])),
  bachelorProject: false,
  ...extra,
})

const MONA = { fullName: 'Dr. Mona Khalil', role: 'ADVISOR' }
const AHMED = { fullName: 'Dr. Ahmed Fathy', role: 'ADVISOR' }

const SCHEDULES = {
  'u-advising': {
    _id: 'as-youssef', studentId: 'u-advising', status: 'READY_FOR_STUDENT_REVIEW', version: 3, term: TERM,
    courses: [
      entry('c-csen301', { LECTURE: 'CSEN301-LECTURE-2', TUTORIAL: 'CSEN301-TUTORIAL-12', LAB: 'CSEN301-LAB-14' }),
      entry('c-math301', { LECTURE: 'MATH301-LECTURE-1', TUTORIAL: 'MATH301-TUTORIAL-13' }),
      entry('c-csen501', { LECTURE: 'CSEN501-LECTURE-1', TUTORIAL: 'CSEN501-TUTORIAL-12', LAB: 'CSEN501-LAB-12' }),
      entry('c-dmet502', { LECTURE: 'DMET502-LECTURE-1', TUTORIAL: 'DMET502-TUTORIAL-7', LAB: 'DMET502-LAB-7' }),
      entry('c-huma501', { LECTURE: 'HUMA501-LECTURE-1', TUTORIAL: 'HUMA501-TUTORIAL-1' }),
    ],
    updatedAt: '2026-10-13T09:15:00+03:00', updatedBy: MONA,
  },
  'stu-farah': {
    _id: 'as-farah', studentId: 'stu-farah', status: 'READY_FOR_STUDENT_REVIEW', version: 2, term: TERM,
    courses: [
      entry('c-csen301', { LECTURE: 'CSEN301-LECTURE-2', TUTORIAL: 'CSEN301-TUTORIAL-9', LAB: 'CSEN301-LAB-9' }),
      entry('c-math301', { LECTURE: 'MATH301-LECTURE-1', TUTORIAL: 'MATH301-TUTORIAL-12' }),
      entry('c-csen503', { LECTURE: 'CSEN503-LECTURE-1', TUTORIAL: 'CSEN503-TUTORIAL-7', LAB: 'CSEN503-LAB-7' }),
    ],
    updatedAt: '2026-10-08T12:30:00+03:00', updatedBy: AHMED,
  },
  // Seeded with a clash (Sunday, slot 4) and missing slots, to show validation.
  'stu-draft': {
    _id: 'as-malak', studentId: 'stu-draft', status: 'DRAFT', version: 5, term: TERM,
    courses: [
      entry('c-csen301', { LECTURE: 'CSEN301-LECTURE-2', LAB: 'CSEN301-LAB-12' }),
      entry('c-math301', { LECTURE: 'MATH301-LECTURE-1', TUTORIAL: 'MATH301-TUTORIAL-12' }),
      entry('c-csen503'),
      entry('c-dmet502', { LECTURE: 'DMET502-LECTURE-1', TUTORIAL: 'DMET502-TUTORIAL-12' }),
    ],
    updatedAt: '2026-10-17T10:10:00+03:00', updatedBy: AHMED,
  },
}

const scheduleById = (scheduleId) => Object.values(SCHEDULES).find((item) => item._id === scheduleId) ?? refuse(404, 'NOT_FOUND', 'This schedule does not exist.')

// ---- What the server sends

const allowanceOf = (studentId) => {
  const student = mockStudent(studentId)
  return creditAllowance(student.semester, student.probation)
}

function credit(schedule) {
  const regular = schedule.courses.filter((item) => !item.bachelorProject)
  const selected = regular.reduce((sum, item) => sum + courseById(item.courseId).creditHours, 0)
  const bachelorHours = schedule.courses.filter((item) => item.bachelorProject).reduce((sum, item) => sum + courseById(item.courseId).creditHours, 0)
  const allowed = allowanceOf(schedule.studentId)
  const approvedExtra = approvedExtraHours(schedule.studentId)
  return { allowed, approvedExtra, selected, bachelorHours, remaining: allowed + approvedExtra - selected }
}

const courseInfo = (courseId) => {
  const { creditHours, code, name, courseType, prerequisites, seasons } = courseById(courseId)
  return { courseId, code, name, creditHours, courseType, prerequisites, seasons }
}

function toServer(schedule) {
  const mandatory = mandatoryOf(schedule.studentId)
  return {
    _id: schedule._id,
    studentId: schedule.studentId,
    status: schedule.status,
    version: schedule.version,
    term: schedule.term,
    courses: schedule.courses.map((item) => {
      const reason = mandatory.find((m) => m.courseId === item.courseId)?.reason ?? null
      return {
        ...courseInfo(item.courseId),
        mandatory: Boolean(reason),
        mandatoryReason: reason,
        bachelorProject: item.bachelorProject,
        components: Object.fromEntries(Object.entries(item.components).map(([type, groupId]) => [type, groupId ? withSeats(groupById(item.courseId, type, groupId)) : null])),
      }
    }),
    credit: credit(schedule),
    visibleToStudent: !EDITABLE.includes(schedule.status),
    updatedAt: schedule.updatedAt,
    updatedBy: schedule.updatedBy,
  }
}

function touch(schedule, action, reason) {
  schedule.version += 1
  schedule.updatedAt = now()
  const by = actor()
  schedule.updatedBy = { fullName: by.fullName, role: by.role }
  if (action) recordActivity(schedule.studentId, action, schedule.version, reason)
  return { schedule: toServer(schedule) }
}

function requireEditable(schedule, expectedVersion) {
  if (!EDITABLE.includes(schedule.status)) refuse(409, 'SCHEDULE_LOCKED', 'This schedule is not a draft. Reopen it to make changes.')
  if (expectedVersion != null && Number(expectedVersion) !== schedule.version) refuse(409, 'VERSION_CONFLICT', 'Someone else changed this schedule since you opened it. The latest version is shown now.')
}

// Every assigned meeting: [{ courseId, code, type, groupId, day, slot }]
function meetingsOf(schedule) {
  return schedule.courses.flatMap((item) => Object.entries(item.components).flatMap(([type, groupId]) => {
    const group = groupId ? groupById(item.courseId, type, groupId) : null
    return (group?.meetings ?? []).map((meeting) => ({ courseId: item.courseId, code: courseById(item.courseId).code, type, groupId, groupNumber: group.groupNumber, day: meeting.day, slot: meeting.slot }))
  }))
}

const LABEL = { LECTURE: 'Lecture', TUTORIAL: 'Tutorial', LAB: 'Lab' }

// ---- Endpoints

export function getSchedule(studentId) {
  const schedule = SCHEDULES[studentId]
  return { schedule: schedule ? toServer(schedule) : null }
}

export function createSchedule(studentId) {
  if (SCHEDULES[studentId]) refuse(409, 'SCHEDULE_EXISTS', 'This student already has a schedule this term.')
  // Mandatory courses go in first and use up hours (63).
  SCHEDULES[studentId] = { _id: nextId('as'), studentId, status: 'DRAFT', version: 0, term: TERM, courses: mandatoryOf(studentId).map((m) => entry(m.courseId)), updatedAt: null, updatedBy: null }
  return touch(SCHEDULES[studentId], 'DRAFT_CREATED')
}

function exclusionReason(course) {
  if (PASSED.includes(course.code)) return 'Already passed'
  if (!course.seasons.includes('WINTER')) return `Not offered in Winter; offered in ${course.seasons.map((s) => s.charAt(0) + s.slice(1).toLowerCase()).join(' and ')}`
  const missing = course.prerequisites.filter((code) => !PASSED.includes(code))
  if (missing.length) return `Needs ${missing.join(' and ')} passed`
  if (!course.published) return 'Not published this term'
  return null
}

export function getCourseOptions(scheduleId) {
  const schedule = scheduleById(scheduleId)
  const mandatory = mandatoryOf(schedule.studentId)
  const isMandatory = (courseId) => mandatory.some((m) => m.courseId === courseId)
  const regular = COURSES.filter((course) => !BACHELOR_ONLY.includes(course.courseId) && !isMandatory(course.courseId))
  return {
    mandatory: mandatory.map((m) => ({ ...courseInfo(m.courseId), mandatoryReason: m.reason })),
    eligible: regular.filter((course) => !exclusionReason(course)).map((course) => courseInfo(course.courseId)),
    excluded: regular.filter((course) => exclusionReason(course)).map((course) => ({ ...courseInfo(course.courseId), reason: exclusionReason(course) })),
  }
}

export function saveCourses(scheduleId, courseIds, expectedVersion) {
  const schedule = scheduleById(scheduleId)
  requireEditable(schedule, expectedVersion)
  const wanted = [...new Set(courseIds)]
  const missingMandatory = mandatoryOf(schedule.studentId).filter((m) => !wanted.includes(m.courseId))
  if (missingMandatory.length) refuse(409, 'MANDATORY_REQUIRED', `${missingMandatory.map((m) => courseById(m.courseId).code).join(' and ')} must stay in the schedule: mandatory courses can only leave through an approved removal request.`)
  const current = new Map(schedule.courses.map((item) => [item.courseId, item]))
  for (const courseId of wanted) {
    const course = courseById(courseId) ?? refuse(400, 'UNKNOWN_COURSE', 'One of the courses does not exist.')
    if (current.get(courseId)?.bachelorProject) continue
    if (BACHELOR_ONLY.includes(courseId)) refuse(409, 'COURSE_NOT_ELIGIBLE', `${course.code} can only be added with the bachelor project.`)
    const reason = mandatoryOf(schedule.studentId).some((m) => m.courseId === courseId) ? null : exclusionReason(course)
    if (reason) refuse(409, 'COURSE_NOT_ELIGIBLE', `${course.code} can't be added: ${reason.toLowerCase()}.`)
  }
  const next = wanted.map((courseId) => current.get(courseId) ?? entry(courseId))
  const hours = next.filter((item) => !item.bachelorProject).reduce((sum, item) => sum + courseById(item.courseId).creditHours, 0)
  const limit = allowanceOf(schedule.studentId) + approvedExtraHours(schedule.studentId)
  if (hours > limit) refuse(409, 'CREDIT_LIMIT_EXCEEDED', `These courses need ${hours} credit hours; the student may take ${limit} (allowance plus approved extra hours). Request extra hours first.`, { selected: hours, limit })
  // Courses taken out give their seats back.
  for (const item of schedule.courses) {
    if (wanted.includes(item.courseId)) continue
    for (const [type, groupId] of Object.entries(item.components)) if (groupId) groupById(item.courseId, type, groupId).assignedStudentCount -= 1
  }
  schedule.courses = next
  return touch(schedule, 'DRAFT_SAVED')
}

export function getSlotOptions(scheduleId, courseId) {
  scheduleById(scheduleId)
  const groups = GROUPS[courseId] ?? refuse(404, 'NOT_FOUND', 'This course has no groups this term.')
  return Object.fromEntries(Object.entries(groups).map(([type, list]) => [type, list.map(withSeats)]))
}

export function assignSlot(scheduleId, courseId, type, groupId, expectedVersion) {
  const schedule = scheduleById(scheduleId)
  requireEditable(schedule, expectedVersion)
  const item = schedule.courses.find((entryItem) => entryItem.courseId === courseId) ?? refuse(409, 'COURSE_NOT_IN_SCHEDULE', 'Add the course before picking its groups.')
  const group = groupById(courseId, type, groupId) ?? refuse(404, 'NOT_FOUND', 'This group does not exist.')
  const previous = item.components[type]
  if (previous === groupId) return { schedule: toServer(schedule) }
  const label = `${courseById(courseId).code} ${LABEL[type]} ${group.groupNumber}`
  if (group.assignedStudentCount >= group.maximumCapacity) refuse(409, 'SEAT_TAKEN', `${label} has no seats left. The seat counts were refreshed; pick another group.`)
  const others = meetingsOf(schedule).filter((meeting) => !(meeting.courseId === courseId && meeting.type === type))
  for (const meeting of group.meetings) {
    const clash = others.find((other) => other.day === meeting.day && other.slot === meeting.slot)
    if (clash) refuse(409, 'SLOT_CLASH', `${label} clashes with ${clash.code} ${LABEL[clash.type]} ${clash.groupNumber} on ${meeting.day}, slot ${meeting.slot}.`, { clashWith: { courseId: clash.courseId, code: clash.code, type: clash.type, day: meeting.day, slot: meeting.slot } })
  }
  if (previous) groupById(courseId, type, previous).assignedStudentCount -= 1
  group.assignedStudentCount += 1
  item.components[type] = groupId
  return touch(schedule, 'DRAFT_SAVED')
}

export function removeSlot(scheduleId, courseId, type, expectedVersion) {
  const schedule = scheduleById(scheduleId)
  requireEditable(schedule, expectedVersion)
  const item = schedule.courses.find((entryItem) => entryItem.courseId === courseId) ?? refuse(409, 'COURSE_NOT_IN_SCHEDULE', 'This course is not in the schedule.')
  const previous = item.components[type]
  if (previous) groupById(courseId, type, previous).assignedStudentCount -= 1
  item.components[type] = null
  return touch(schedule, 'DRAFT_SAVED')
}

function issuesOf(schedule) {
  const issues = []
  const selected = schedule.courses.map((item) => item.courseId)
  for (const m of mandatoryOf(schedule.studentId)) {
    if (!selected.includes(m.courseId)) issues.push({ type: 'MISSING_MANDATORY_COURSE', severity: 'BLOCKING', courseId: m.courseId, message: `${courseById(m.courseId).code} is mandatory and not in the schedule.` })
  }
  for (const item of schedule.courses) {
    const missing = TYPES.filter((type) => type in item.components && !item.components[type])
    if (missing.length) issues.push({ type: 'MISSING_SLOT', severity: 'BLOCKING', courseId: item.courseId, message: `${courseById(item.courseId).code}: no ${missing.map((type) => LABEL[type].toLowerCase()).join(', ')} group picked yet.` })
  }
  const meetings = meetingsOf(schedule)
  const seen = new Set()
  for (const a of meetings) {
    for (const b of meetings) {
      const key = [a.groupId, b.groupId].sort().join('|')
      if (a === b || a.day !== b.day || a.slot !== b.slot || seen.has(key)) continue
      seen.add(key)
      issues.push({ type: 'CLASH', severity: 'BLOCKING', courseId: a.courseId, message: `${a.code} ${LABEL[a.type]} ${a.groupNumber} and ${b.code} ${LABEL[b.type]} ${b.groupNumber} overlap on ${a.day}, slot ${a.slot}.` })
    }
  }
  const hours = credit(schedule)
  if (hours.remaining < 0) issues.push({ type: 'CREDIT_HOURS', severity: 'BLOCKING', courseId: null, message: `${hours.selected} credit hours selected; ${hours.allowed + hours.approvedExtra} allowed.` })
  if (hours.bachelorHours > 0) issues.push({ type: 'CREDIT_HOURS', severity: 'WARNING', courseId: 'c-bach001', message: `The bachelor-project term adds ${hours.bachelorHours} extra hours, which the student pays for.` })
  return issues
}

export function getValidation(scheduleId) {
  const issues = issuesOf(scheduleById(scheduleId))
  return { issues, complete: !issues.some((issue) => issue.type === 'MISSING_MANDATORY_COURSE' || issue.type === 'MISSING_SLOT'), blocking: issues.some((issue) => issue.severity === 'BLOCKING') }
}

export function markReady(scheduleId) {
  const schedule = scheduleById(scheduleId)
  requireEditable(schedule)
  const blocking = issuesOf(schedule).filter((issue) => issue.severity === 'BLOCKING')
  if (blocking.length) refuse(409, 'VALIDATION_BLOCKED', `Resolve ${blocking.length === 1 ? 'the blocking issue' : `the ${blocking.length} blocking issues`} first.`, { issues: blocking })
  schedule.status = 'READY_FOR_STUDENT_REVIEW'
  return touch(schedule, 'READY_FOR_REVIEW')
}

export function processSchedule(scheduleId) {
  const schedule = scheduleById(scheduleId)
  if (!PROCESSABLE.includes(schedule.status)) refuse(409, 'NOT_READY', schedule.status === 'PROCESSED' ? 'This schedule is already processed.' : 'Mark the schedule ready for student review first.')
  const blockers = []
  for (const request of pendingSlotChanges(schedule.studentId)) {
    blockers.push({ type: 'PENDING_SLOT_CHANGE', message: `The slot-change request for ${request.course.code} ${LABEL[request.componentType].toLowerCase()} is still pending.`, link: `/slot-change-requests/${request._id}` })
  }
  const money = extraHoursBlockers(schedule.studentId)
  if (money.pendingApproval) blockers.push({ type: 'PENDING_APPROVAL', message: 'An extra-hours request is waiting for the Coordinator.', link: `/students/${schedule.studentId}/extra-hours` })
  if (money.paymentChoice) blockers.push({ type: 'PAYMENT_CHOICE', message: 'The student has not chosen how to pay for approved extra hours.', link: `/students/${schedule.studentId}/extra-hours` })
  if (blockers.length) refuse(409, 'PROCESS_BLOCKED', "This schedule can't be processed yet.", { blockers })
  schedule.status = 'PROCESSED'
  return touch(schedule, 'PROCESSED')
}

export function reopenSchedule(scheduleId, reason) {
  const schedule = scheduleById(scheduleId)
  if (EDITABLE.includes(schedule.status)) refuse(409, 'ALREADY_DRAFT', 'This schedule is already a draft.')
  if (String(reason ?? '').trim().length < 10) refuse(400, 'REASON_REQUIRED', 'Give a reason of at least 10 characters.', { fieldErrors: { reason: 'Give a reason of at least 10 characters.' } })
  schedule.status = 'DRAFT'
  return touch(schedule, 'REOPENED', reason.trim())
}

// ---- Bachelor project (60)

export function getBachelorOptions(scheduleId) {
  const schedule = scheduleById(scheduleId)
  const student = mockStudent(schedule.studentId)
  const inSchedule = (courseId) => schedule.courses.find((item) => item.courseId === courseId)
  const current = inSchedule('c-bach001')
  return {
    eligible: student.bachelorMissing.length === 0,
    missing: student.bachelorMissing,
    seasons: ['WINTER', 'SPRING'],
    coreCourses: COURSES.filter((course) => course.courseType === 'CORE' && !BACHELOR_ONLY.includes(course.courseId) && !exclusionReason(course) && !(inSchedule(course.courseId) && !inSchedule(course.courseId).bachelorProject)).map((course) => courseInfo(course.courseId)),
    humaCourses: BACHELOR_HUMA.map(courseInfo),
    current: current ? {
      season: current.season,
      coreCourseIds: schedule.courses.filter((item) => item.bachelorProject && courseById(item.courseId).courseType === 'CORE' && item.courseId !== 'c-bach001').map((item) => item.courseId),
      humaCourseIds: schedule.courses.filter((item) => item.bachelorProject && BACHELOR_HUMA.includes(item.courseId)).map((item) => item.courseId),
    } : null,
  }
}

export function setBachelorProject(scheduleId, { season, coreCourseIds = [], humaCourseIds = [] }, expectedVersion) {
  const schedule = scheduleById(scheduleId)
  requireEditable(schedule, expectedVersion)
  const student = mockStudent(schedule.studentId)
  if (student.bachelorMissing.length) refuse(409, 'NOT_ELIGIBLE', `Not eligible for the bachelor project: ${student.bachelorMissing.join('; ')}.`)
  if (!['WINTER', 'SPRING'].includes(season)) refuse(400, 'INVALID_SEASON', 'Choose Winter or Spring.', { fieldErrors: { season: 'Choose Winter or Spring.' } })
  if (coreCourseIds.length > 2) refuse(400, 'TOO_MANY_CORE', 'At most 2 core courses can go with the bachelor project.', { fieldErrors: { coreCourseIds: 'Choose at most 2 core courses.' } })
  if (humaCourseIds.length > 2 || humaCourseIds.some((id) => !BACHELOR_HUMA.includes(id))) refuse(400, 'TOO_MANY_HUMA', 'At most 2 humanities courses: German, Seminar, Introduction to Management or Project Management.', { fieldErrors: { humaCourseIds: 'Choose at most 2 of the listed humanities.' } })
  for (const item of schedule.courses.filter((course) => course.bachelorProject)) {
    for (const [type, groupId] of Object.entries(item.components)) if (groupId) groupById(item.courseId, type, groupId).assignedStudentCount -= 1
  }
  const regular = schedule.courses.filter((item) => !item.bachelorProject && !coreCourseIds.includes(item.courseId))
  schedule.courses = [...regular, ...['c-bach001', ...coreCourseIds, ...humaCourseIds].map((courseId) => entry(courseId, {}, { bachelorProject: true, season }))]
  return touch(schedule, 'DRAFT_SAVED')
}

// ---- Used by the other fakes

export const scheduleStatusOf = (studentId) => SCHEDULES[studentId]?.status ?? 'NOT_STARTED'

// The student's assigned sessions in the server's timetable shape.
export function studentTimetable(studentId) {
  const schedule = SCHEDULES[studentId]
  if (!schedule) return []
  return schedule.courses.map((item) => {
    const course = courseById(item.courseId)
    return {
      courseId: item.courseId, courseCode: course.code, courseName: course.name,
      slots: [{ meetings: Object.entries(item.components).flatMap(([type, groupId]) => {
        const group = groupId ? groupById(item.courseId, type, groupId) : null
        return (group?.meetings ?? []).map((meeting) => ({ ...meeting, type, groupNumber: type === 'LECTURE' ? group.groupNumber : null, tutorialNumber: type === 'LECTURE' ? null : group.groupNumber }))
      }) }],
    }
  })
}

export const assignedGroupOf = (studentId, courseId, type) => SCHEDULES[studentId]?.courses.find((item) => item.courseId === courseId)?.components[type] ?? null

// Applies an approved slot change (47-48): the status stays as it was.
export function applySlotChange(studentId, courseId, type, groupId) {
  const schedule = SCHEDULES[studentId]
  const item = schedule?.courses.find((entryItem) => entryItem.courseId === courseId)
  if (!item) return
  const previous = item.components[type]
  if (previous) groupById(courseId, type, previous).assignedStudentCount -= 1
  groupById(courseId, type, groupId).assignedStudentCount += 1
  item.components[type] = groupId
  touch(schedule, 'SLOT_CHANGE_APPLIED')
}

// An approved removal request takes the course off the mandatory list and
// out of an unprocessed draft (69).
export function dropMandatory(studentId, courseId) {
  MANDATORY[studentId] = mandatoryOf(studentId).filter((m) => m.courseId !== courseId)
  const schedule = SCHEDULES[studentId]
  if (schedule && schedule.status !== 'PROCESSED') {
    const item = schedule.courses.find((entryItem) => entryItem.courseId === courseId)
    if (item) {
      for (const [type, groupId] of Object.entries(item.components)) if (groupId) groupById(courseId, type, groupId).assignedStudentCount -= 1
      schedule.courses = schedule.courses.filter((entryItem) => entryItem.courseId !== courseId)
      touch(schedule, 'DRAFT_SAVED')
    }
  }
}

// The student's mandatory courses with their reason, for the removal fake.
export const mandatoryCoursesOf = (studentId) => mandatoryOf(studentId).map((m) => ({ ...courseInfo(m.courseId), mandatoryReason: m.reason }))

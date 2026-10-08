import { SESSION_TYPES, SESSION_TYPE_LABELS } from './timetable.js'

// Figures derived from an offering's course and instructor roster, shared by
// the offerings pages and the schedule templates.

const TYPE_ORDER = [SESSION_TYPES.LECTURE, SESSION_TYPES.TUTORIAL, SESSION_TYPES.LAB]

// What an instructor does on an offering. Agreed with Belal, from his handoff
// of 8 Oct 2026 (server/models/courseOfferingModel.js). The values are the
// server's own and are also what is shown.
export const INSTRUCTOR_TYPES = {
  LECTURER: 'Lecturer',
  TA_TUTORIAL: 'TA Tutorial',
  TA_LAB: 'TA Lab',
}

export const INSTRUCTOR_TYPE_OPTIONS = Object.values(INSTRUCTOR_TYPES).map((type) => ({ value: type, label: type }))

// The category that teaches each part of a course.
export const INSTRUCTOR_TYPE_FOR = {
  [SESSION_TYPES.LECTURE]: INSTRUCTOR_TYPES.LECTURER,
  [SESSION_TYPES.TUTORIAL]: INSTRUCTOR_TYPES.TA_TUTORIAL,
  [SESSION_TYPES.LAB]: INSTRUCTOR_TYPES.TA_LAB,
}

const HOURS_FIELD = {
  [SESSION_TYPES.LECTURE]: 'lectureHours',
  [SESSION_TYPES.TUTORIAL]: 'tutorialHours',
  [SESSION_TYPES.LAB]: 'labHours',
}

// A course's weekly hours of one session type, from the catalogue.
export function weeklyHours(course, type) {
  return course?.[HOURS_FIELD[type]] ?? 0
}

// The session types a course is taught in: those it has weekly hours for.
export function taughtTypes(course) {
  return TYPE_ORDER.filter((type) => weeklyHours(course, type) > 0)
}

// "Lecture 2 h · Tutorial 2 h · Lab 2 h"
export function hoursSummary(course) {
  return taughtTypes(course)
    .map((type) => `${SESSION_TYPE_LABELS[type]} ${weeklyHours(course, type)} h`)
    .join(' · ')
}

// The roster entries of one category, in the order they were added.
export function instructorsOfType(instructors, type) {
  return instructors.filter((instructor) => instructor.type === type)
}

// The categories a course needs and its roster doesn't have yet: schedule
// generation refuses a course whose lecture, tutorial or lab has nobody to
// teach it. ['TA Lab']
export function rosterGaps(course, instructors) {
  return taughtTypes(course)
    .map((type) => INSTRUCTOR_TYPE_FOR[type])
    .filter((type) => !instructorsOfType(instructors, type).length)
}

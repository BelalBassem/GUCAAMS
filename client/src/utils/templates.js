import { SESSION_TYPES, SESSION_TYPE_LABELS, WEEK_PATTERNS } from './timetable.js'

// Helpers for the generated schedule templates (reqs 28, 29).

// The two kinds of template. The value is the segment in the page's URL.
export const TEMPLATE_KINDS = {
  LECTURE: 'lectures',
  TUTORIAL: 'tutorials',
}

const TYPE_PREFIX = { [SESSION_TYPES.LECTURE]: 'L', [SESSION_TYPES.TUTORIAL]: 'T', [SESSION_TYPES.LAB]: 'P' }

// "L1" for lecture group 1; "T3" and "P3" for the tutorial and the lab of
// tutorial number 3. What a timetable block shows next to the room.
export function groupLabel(type, groupNumber, tutorialNumber) {
  const number = type === SESSION_TYPES.LECTURE ? groupNumber : tutorialNumber
  return number == null ? null : `${TYPE_PREFIX[type]}${number}`
}

// "Lecture group 1", "Group 1 · Tutorial 3"
export function templateName(template) {
  if (template.kind === TEMPLATE_KINDS.LECTURE) return `Lecture group ${template.groupNumber}`
  return `Group ${template.groupNumber} · Tutorial ${template.tutorialNumber}`
}

// Every session of the students of a template: for a tutorial group, its
// group's lectures with its own tutorials and labs.
export const finalSessions = (template) => [...template.lectures, ...template.sessions]

// "4 lectures · 3 tutorials · 2 labs", leaving out a type with no session.
export function sessionCounts(sessions) {
  return Object.values(SESSION_TYPES)
    .map((type) => [type, sessions.filter((session) => session.type === type).length])
    .filter(([, count]) => count)
    .map(([type, count]) => `${count} ${SESSION_TYPE_LABELS[type].toLowerCase()}${count === 1 ? '' : 's'}`)
    .join(' · ')
}

export const templatePath = (template) => `/schedule-templates/${template.kind}/${template.id}`

// The teaching weeks a session is held in: 1 is an odd week, 2 an even one.
const weeksOf = (session) => (session.weekPattern === WEEK_PATTERNS.EVERY_WEEK ? [1, 2] : [session.weekPattern === WEEK_PATTERNS.ODD_WEEKS ? 1 : 2])

// Two sessions meet at the same time: same day and slot, in a week both are
// held in. A weekly session overlaps both alternating ones; an odd-week and an
// even-week session can share a slot.
export function sessionsOverlap(a, b) {
  return a.day === b.day && a.slot === b.slot && weeksOf(a).some((week) => weeksOf(b).includes(week))
}

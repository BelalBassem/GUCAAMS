// The shape of the teaching week used by WeeklyTimetable.
// Status: proposed. The days and slot times are an open point with Mazen.

export const DAYS = [
  { key: 'SAT', short: 'Sat', label: 'Saturday' },
  { key: 'SUN', short: 'Sun', label: 'Sunday' },
  { key: 'MON', short: 'Mon', label: 'Monday' },
  { key: 'TUE', short: 'Tue', label: 'Tuesday' },
  { key: 'WED', short: 'Wed', label: 'Wednesday' },
  { key: 'THU', short: 'Thu', label: 'Thursday' },
]

export const SLOTS = [
  { slot: 1, start: '08:15', end: '09:45' },
  { slot: 2, start: '10:00', end: '11:30' },
  { slot: 3, start: '11:45', end: '13:15' },
  { slot: 4, start: '13:45', end: '15:15' },
  { slot: 5, start: '15:45', end: '17:15' },
]

export const SESSION_TYPES = {
  LECTURE: 'LECTURE',
  TUTORIAL: 'TUTORIAL',
  LAB: 'LAB',
}

export const SESSION_TYPE_LABELS = {
  [SESSION_TYPES.LECTURE]: 'Lecture',
  [SESSION_TYPES.TUTORIAL]: 'Tutorial',
  [SESSION_TYPES.LAB]: 'Lab',
}

// Tint of a session block: lecture ember, tutorial sage, lab sand.
export const SESSION_TYPE_CLASSES = {
  [SESSION_TYPES.LECTURE]: 'border-lec-line bg-lec-bg text-lec-ink',
  [SESSION_TYPES.TUTORIAL]: 'border-tut-line bg-tut-bg text-tut-ink',
  [SESSION_TYPES.LAB]: 'border-lab-line bg-lab-bg text-lab-ink',
}

// "T7 · C5.110", or the room alone when the group number is not known.
export const sessionPlace = (session) => [session.group, session.room].filter(Boolean).join(' · ')

// The number belongs to the slot's component; tutorials and labs share a subgroup
// in generated schedules. Legacy session.group values are L1 / T3 / P3.
export function sessionGroup(session) {
  const label = session.type === SESSION_TYPES.LECTURE ? 'Group' : SESSION_TYPE_LABELS[session.type]
  const number = (session.type === SESSION_TYPES.LECTURE ? session.groupNumber : session.type === SESSION_TYPES.TUTORIAL ? session.tutorialNumber : session.labNumber ?? session.tutorialNumber)
    ?? String(session.group ?? '').match(/^(?:L|T|P)?(\d+)$/)?.[1]
  return number == null ? `${label} number unavailable` : `${label} ${number}`
}

export function sessionInstructor(session) {
  const instructors = session.instructors ?? (session.instructor ? [session.instructor] : [])
  const names = instructors.map((instructor) => typeof instructor === 'string' ? instructor : instructor.name ?? instructor.fullName).filter(Boolean)
  return [...new Set(names)].join(', ') || 'Not announced yet'
}

// Total credit hours of [{ creditHours }], or null when any of them is not known.
export function totalCreditHours(courses = []) {
  return courses.every((course) => course.creditHours != null) ? courses.reduce((total, course) => total + course.creditHours, 0) : null
}

export function dayLabel(key) {
  return DAYS.find((d) => d.key === key)?.label ?? key
}

export function slotTimes(slot, slots = SLOTS) {
  return slots.find((s) => s.slot === slot)
}

// ---- Meetings as the server stores them: a day by its full name and a start
// and end time. The app works in day keys and slot numbers.

// 'SAT' from 'Saturday'. A day outside the teaching week keeps its name.
export function dayKey(name) {
  return DAYS.find((d) => d.label === name)?.key ?? name
}

// The slot number that runs exactly from `start` to `end`, or null.
export function slotAt(start, end) {
  return SLOTS.find((s) => s.start === start && s.end === end)?.slot ?? null
}

// A meeting is held every week, or every other week.
export const WEEK_PATTERNS = {
  EVERY_WEEK: 'EVERY_WEEK',
  ODD_WEEKS: 'ODD_WEEKS',
  EVEN_WEEKS: 'EVEN_WEEKS',
}

export const WEEK_PATTERN_LABELS = {
  [WEEK_PATTERNS.EVERY_WEEK]: 'Every week',
  [WEEK_PATTERNS.ODD_WEEKS]: 'Odd weeks',
  [WEEK_PATTERNS.EVEN_WEEKS]: 'Even weeks',
}

export const isAlternating = (meeting) => meeting.weekPattern === WEEK_PATTERNS.ODD_WEEKS || meeting.weekPattern === WEEK_PATTERNS.EVEN_WEEKS

// "08:15–09:45" for a meeting { slot, startTime, endTime }. A meeting saved
// before slots were introduced shows the times it was saved with.
export function meetingTime(meeting) {
  const times = slotTimes(meeting.slot)
  if (times) return `${times.start}–${times.end}`
  return meeting.startTime && meeting.endTime ? `${meeting.startTime}–${meeting.endTime}` : 'No time'
}

// "08:15–09:45 · odd weeks": the time, and the weeks when it is not every week.
export function meetingWhen(meeting) {
  return isAlternating(meeting) ? `${meetingTime(meeting)} · ${WEEK_PATTERN_LABELS[meeting.weekPattern].toLowerCase()}` : meetingTime(meeting)
}

// The 90-minute sessions a group needs for a course's weekly hours: one every
// week for each two hours, and one every other week for an odd hour.
// { weekly, alternating }   Agreed with Mazen (server/config/teachingTimetable.js).
export function sessionsForHours(hours) {
  const value = hours ?? 0
  return { weekly: Math.floor(value / 2), alternating: value % 2 }
}

// "1 weekly session and 1 alternate-week session"
export function sessionsText(hours) {
  const { weekly, alternating } = sessionsForHours(hours)
  const parts = []
  if (weekly) parts.push(`${weekly} weekly ${weekly === 1 ? 'session' : 'sessions'}`)
  if (alternating) parts.push('1 alternate-week session')
  return parts.join(' and ') || 'no sessions'
}

const cellKey = (day, slot) => `${day}-${slot}`

// Groups sessions by "DAY-slot". A cell with more than one session is a clash.
export function groupByCell(sessions = []) {
  const cells = new Map()
  for (const session of sessions) {
    const key = cellKey(session.day, session.slot)
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(session)
  }
  return cells
}

// Sessions sharing a cell clash unless they are held in different weeks (one
// on odd weeks, the other on even weeks).
export function cellClashes(list = []) {
  return list.some((a, index) => list.slice(index + 1).some((b) => !isAlternating(a) || !isAlternating(b) || a.weekPattern === b.weekPattern))
}

// [{ day, slot, sessions }] for every cell whose sessions clash.
export function findClashes(sessions = []) {
  const clashes = []
  for (const [key, list] of groupByCell(sessions)) {
    if (cellClashes(list)) {
      const [day, slot] = key.split('-')
      clashes.push({ day, slot: Number(slot), sessions: list })
    }
  }
  return clashes
}

// Days with no session at all, in week order.
export function daysOff(sessions = []) {
  const used = new Set(sessions.map((s) => s.day))
  return DAYS.filter((d) => !used.has(d.key)).map((d) => d.key)
}

// A short signature of what a cell holds, used to mark differences in compare mode.
// Each session counts by its own group (a lecture by its lecture group, a
// tutorial or lab by its number), so a shared lecture is not marked as changed.
export function cellSignature(sessions = []) {
  return sessions
    .map((s) => `${s.courseId ?? s.code}|${s.type}|${sessionGroup(s)}|${s.room}|${s.weekPattern}`)
    .sort()
    .join(';')
}

const minutes = (time) => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

// Figures for a "This week" card:
// { sessions, contactHours, daysOff: [labels], earliestStart, latestFinish }
// `slotList` is the slot times to read them from, when the server sent its own.
export function weekSummary(sessions = [], slotList = SLOTS) {
  const slots = sessions.map((s) => slotList.find((slot) => slot.slot === s.slot)).filter(Boolean)
  const contact = slots.reduce((total, slot) => total + minutes(slot.end) - minutes(slot.start), 0)
  return {
    sessions: sessions.length,
    contactHours: contact / 60,
    daysOff: daysOff(sessions).map(dayLabel),
    earliestStart: slots.map((slot) => slot.start).sort()[0] ?? null,
    latestFinish: slots.map((slot) => slot.end).sort().at(-1) ?? null,
  }
}

// How many of `sessions` have no match in `mine`: same course, type, day,
// slot, week pattern, group and room, and the same tutorial for tutorials and
// labs (a lecture is shared by every tutorial of its group).
export function countDifferentSessions(sessions = [], mine = []) {
  const signature = (s) => `${s.day}|${s.slot}|${s.courseId}|${s.type}|${s.groupNumber}|${s.type === SESSION_TYPES.LECTURE ? '' : s.tutorialNumber}|${s.room}|${s.weekPattern}`
  const own = new Set(mine.map(signature))
  return sessions.filter((session) => !own.has(signature(session))).length
}

const JS_DAY = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, SAT: 6 }
const DAY_MS = 86_400_000
const cairoClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const cairoParts = (date) => Object.fromEntries(cairoClock.formatToParts(date).map(({ type, value }) => [type, Number(value)]))
const calendarDay = ({ year, month, day }) => Date.UTC(year, month - 1, day)

function teachingDay(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : calendarDay(cairoParts(date))
}

// Look through a full two-week teaching cycle so alternating classes are included.
export function nextSession(sessions = [], now = new Date(), { term, slots = SLOTS, includeInProgress = true } = {}) {
  const clock = cairoParts(now)
  const today = calendarDay(clock)
  const nowMinutes = clock.hour * 60 + clock.minute
  const termStart = teachingDay(term?.teachingStart)
  const termEnd = teachingDay(term?.teachingEnd)
  const firstDay = Math.max(today, termStart ?? today)
  const lastDay = Math.min(firstDay + 14 * DAY_MS, termEnd ?? Infinity)
  const firstSaturday = termStart == null ? null : termStart - ((new Date(termStart).getUTCDay() + 1) % 7) * DAY_MS
  const timed = sessions.flatMap((session) => {
    const times = slotTimes(session.slot, slots)
    return times ? [{ session, start: minutes(times.start), end: minutes(times.end) }] : []
  }).sort((a, b) => a.start - b.start)

  for (let day = firstDay; day <= lastDay; day += DAY_MS) {
    const utc = new Date(day)
    const week = firstSaturday == null ? null : Math.floor((day - firstSaturday) / (7 * DAY_MS)) + 1
    const pattern = week % 2 ? WEEK_PATTERNS.ODD_WEEKS : WEEK_PATTERNS.EVEN_WEEKS
    const daily = timed.filter(({ session }) => JS_DAY[session.day] === utc.getUTCDay() &&
      (week == null || !isAlternating(session) || session.weekPattern === pattern))
    const entry = daily.find(({ start, end }) => day !== today || (includeInProgress ? end : start) > nowMinutes)
    if (!entry) continue
    return {
      session: entry.session,
      date: new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate()),
      inProgress: day === today && entry.start <= nowMinutes,
      following: daily.find(({ start }) => start > entry.start)?.session ?? null,
    }
  }
  return null
}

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

export function dayLabel(key) {
  return DAYS.find((d) => d.key === key)?.label ?? key
}

export function slotTimes(slot) {
  return SLOTS.find((s) => s.slot === slot)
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

// "08:15–09:45" for a meeting { slot, startTime, endTime }. A meeting that is
// not on a teaching slot shows the times it was saved with.
export function meetingTime(meeting) {
  const times = slotTimes(meeting.slot)
  return times ? `${times.start}–${times.end}` : `${meeting.startTime}–${meeting.endTime}`
}

// How many slots a week a group needs for a course's weekly hours. Catalogue
// hours are 45-minute periods and a slot is two of them.
// Status: proposed (Mazen, BACKEND_QUESTIONS.txt 2.1), including rounding odd hours up.
export function slotsForHours(hours) {
  return Math.ceil((hours ?? 0) / 2)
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

// [{ day, slot, sessions }] for every cell holding more than one session.
export function findClashes(sessions = []) {
  const clashes = []
  for (const [key, list] of groupByCell(sessions)) {
    if (list.length > 1) {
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
export function cellSignature(sessions = []) {
  return sessions
    .map((s) => `${s.code}|${s.type}|${s.group}`)
    .sort()
    .join(';')
}

const minutes = (time) => {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

// Figures for a "This week" card:
// { sessions, contactHours, daysOff: [labels], earliestStart, latestFinish }
export function weekSummary(sessions = []) {
  const slots = sessions.map((s) => slotTimes(s.slot)).filter(Boolean)
  const contact = slots.reduce((total, slot) => total + minutes(slot.end) - minutes(slot.start), 0)
  return {
    sessions: sessions.length,
    contactHours: contact / 60,
    daysOff: daysOff(sessions).map(dayLabel),
    earliestStart: slots.map((slot) => slot.start).sort()[0] ?? null,
    latestFinish: slots.map((slot) => slot.end).sort().at(-1) ?? null,
  }
}

// Date.getDay() numbers for the teaching week.
const JS_DAY = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, SAT: 6 }

// The session in progress or the next one to start, looking up to a week ahead:
// { session, date, inProgress, following } where `following` is the session
// after it on the same day. Null when there are no sessions.
export function nextSession(sessions = [], now = new Date()) {
  const nowMinutes = now.getHours() * 60 + now.getMinutes()
  for (let offset = 0; offset <= 7; offset += 1) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
    const today = sessions.filter((s) => JS_DAY[s.day] === date.getDay()).sort((a, b) => a.slot - b.slot)
    const index = offset === 0 ? today.findIndex((s) => minutes(slotTimes(s.slot).end) > nowMinutes) : 0
    const session = today[index]
    if (session) {
      const inProgress = offset === 0 && minutes(slotTimes(session.slot).start) <= nowMinutes
      return { session, date, inProgress, following: today[index + 1] ?? null }
    }
  }
  return null
}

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

export function dayLabel(key) {
  return DAYS.find((d) => d.key === key)?.label ?? key
}

export function slotTimes(slot) {
  return SLOTS.find((s) => s.slot === slot)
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

import { DAYS, dayLabel } from './timetable.js'

// Scheduling preferences of an advising student (reqs 57, 58).
// Shared by the Preferences page and the Preferences tab of the student hub.

export const DAY_CHOICES = {
  PREFER: 'PREFER',
  AVOID: 'AVOID',
  DAY_OFF: 'DAY_OFF',
}

export const DAY_CHOICE_OPTIONS = [
  { value: DAY_CHOICES.PREFER, label: 'Prefer', icon: 'check' },
  { value: DAY_CHOICES.AVOID, label: 'Avoid', icon: 'x' },
  { value: DAY_CHOICES.DAY_OFF, label: 'Day off', icon: 'sun' },
]

export const RANGE_KINDS = {
  PREFER: 'PREFER',
  AVOID: 'AVOID',
}

export const RANGE_KIND_OPTIONS = [
  { value: RANGE_KINDS.PREFER, label: 'Prefer' },
  { value: RANGE_KINDS.AVOID, label: 'Avoid' },
]

export const MAX_DAYS_OFF = 2
export const MAX_PREFERRED_GROUPS = 3
export const NOTE_MAX_LENGTH = 500

export const EMPTY_PREFERENCES = { days: {}, timeRanges: [], groups: [], note: '', priority: [] }

const DAY_ITEM = {
  [DAY_CHOICES.PREFER]: (day) => ({ title: `Prefer ${day}`, category: 'Preferred day' }),
  [DAY_CHOICES.AVOID]: (day) => ({ title: `Avoid ${day}`, category: 'Avoided day' }),
  [DAY_CHOICES.DAY_OFF]: (day) => ({ title: `Day off on ${day}`, category: 'Desired day off' }),
}

// True when a time range ends after it starts ("HH:mm" strings compare in order).
export function isValidRange(range) {
  return range.to > range.from
}

// Everything the student asked for, as one list in priority order:
// [{ key, title, category }]. `priority` holds the keys in the saved order;
// anything not in it yet goes to the end.
export function rankedItems(preferences) {
  const items = []
  for (const day of DAYS) {
    const choice = preferences.days[day.key]
    if (DAY_ITEM[choice]) items.push({ key: `day:${day.key}`, ...DAY_ITEM[choice](dayLabel(day.key)) })
  }
  for (const range of preferences.timeRanges) {
    const avoid = range.kind === RANGE_KINDS.AVOID
    items.push({
      key: `time:${range.id}`,
      title: `${avoid ? 'No classes' : 'Classes'} between ${range.from} and ${range.to}`,
      category: avoid ? 'Avoided time range' : 'Preferred time range',
    })
  }
  if (preferences.groups.length) {
    items.push({ key: 'groups', title: `Group ${preferences.groups.join(', then ')}`, category: 'Preferred groups' })
  }
  const rank = (item) => {
    const index = preferences.priority.indexOf(item.key)
    return index === -1 ? Number.MAX_SAFE_INTEGER : index
  }
  // Array.prototype.sort is stable, so unranked items keep their natural order.
  return items.sort((a, b) => rank(a) - rank(b))
}

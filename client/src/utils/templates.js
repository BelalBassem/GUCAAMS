import { formatTimeRange } from './formatters.js'
import { dayLabel, slotTimes } from './timetable.js'

// Helpers for standard schedule templates (reqs 28-30).

// "CS semester 5, group T7"
export function templateName(template) {
  return `${template.major} semester ${template.semester}, group ${template.group}`
}

// "CSEN 501 Tutorial": one lecture, tutorial or lab a template must contain.
export const requirementKey = (item) => `${item.code}|${item.type}`

// "T9 · Saturday 13:45–15:15 · C7.203 · 3 seats left"
export function slotOptionLabel(slot) {
  const times = slotTimes(slot.slot)
  const seats = slot.remaining <= 0 ? 'full' : `${slot.remaining} seats left`
  return `${slot.group} · ${dayLabel(slot.day)} ${formatTimeRange(times.start, times.end)} · ${slot.room} · ${seats}`
}

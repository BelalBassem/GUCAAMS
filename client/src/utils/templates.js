import { dayLabel, meetingWhen } from './timetable.js'

// Helpers for standard schedule templates (reqs 28-30).

// "CSEN semester 5, group T7"
export function templateName(template) {
  return `${template.major} semester ${template.semester}, group ${template.group}`
}

// "CSEN501 Tutorial": one lecture, tutorial or lab a template must contain.
export const requirementKey = (item) => `${item.code}|${item.type}`

// "Saturday 13:45–15:15 · C7.203": when and where a group meets, one entry per meeting.
export function slotMeetings(slot) {
  return slot.meetings.map((meeting) => `${dayLabel(meeting.day)} ${meetingWhen(meeting)} · ${meeting.room}`)
}

// "T9 · Saturday 13:45–15:15 · C7.203 · 3 seats left"
export function slotOptionLabel(slot) {
  const seats = slot.remaining <= 0 ? 'full' : `${slot.remaining} seats left`
  return `${slot.group} · ${slotMeetings(slot).join(', ') || 'no meetings'} · ${seats}`
}

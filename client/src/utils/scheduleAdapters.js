import { SESSION_TYPES, WEEK_PATTERNS, dayKey } from './timetable.js'
import { groupLabel } from './templates.js'
import { roomLocation } from '../services/roomService.js'

// Shared by student schedules and offering options. Session identity comes from
// the source template, so simultaneous groups never share a React key.
export function toScheduleSession(slot, course, { rooms = [], groupNumber: assignedGroup = null, tutorialNumber: assignedTutorial = null, labNumber: assignedLab = null } = {}) {
  const type = String(slot.type ?? slot.componentType).toUpperCase()
  const day = dayKey(slot.day.charAt(0).toUpperCase() + slot.day.slice(1))
  const groupNumber = slot.groupNumber ?? assignedGroup
  const tutorialNumber = slot.tutorialNumber ?? assignedTutorial ?? null
  const labNumber = slot.labNumber ?? (type === SESSION_TYPES.LAB ? tutorialNumber ?? assignedLab : null)
  const group = groupLabel(type, groupNumber, type === SESSION_TYPES.LAB ? labNumber : tutorialNumber)
  const weekPattern = slot.weekPattern ?? WEEK_PATTERNS.EVERY_WEEK
  const code = course.courseCode ?? course.code
  return {
    ...slot,
    id: slot.id ?? `${day}-${slot.slot}-${code}-${type}-${weekPattern}-${group ?? ''}`,
    courseId: String(slot.courseId ?? course.courseId ?? course.id ?? code),
    day, slot: slot.slot, weekPattern, code, name: course.courseName ?? course.name,
    type, group, groupNumber, tutorialNumber, labNumber,
    roomId: slot.room?._id ?? slot.room,
    room: roomLocation(slot.room, rooms),
    instructors: slot.instructors ?? (slot.instructor ? [slot.instructor] : []),
  }
}

export function toScheduleSessions(timetable = [], options = {}) {
  return timetable.flatMap((course) =>
    (course.slots?.flatMap((slot) => slot.meetings ?? [slot]) ?? course.meetings ?? [])
      .filter((slot) => slot.day && slot.slot)
      .map((slot) => toScheduleSession(slot, course, options)))
}

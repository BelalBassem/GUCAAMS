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
    room: slot.roomLocation ?? roomLocation(slot.room, rooms),
    instructors: slot.instructors ?? (slot.instructor ? [slot.instructor] : []),
  }
}

export function toScheduleSessions(timetable = [], options = {}) {
  return timetable.flatMap((course) =>
    (course.slots?.flatMap((slot) => slot.meetings ?? [slot]) ?? course.meetings ?? [])
      .filter((slot) => slot.day && slot.slot)
      .map((slot) => toScheduleSession(slot, course, options)))
}

// One group of one component of a course, as the Sprint 2 endpoints send it
// (schedule builder, slot options, slot-change alternatives).
// Server:   { groupId, groupNumber, meetings: [{ day ('Sunday'), slot, room, weekPattern, instructors }],
//             maximumCapacity?, assignedStudentCount?, remainingCapacity? }
// Returns:  { id, groupNumber, type, label ('T12'), sessions: [schedule session],
//             maximumCapacity, assignedStudentCount, remainingCapacity }   capacities null when not sent
// course:   { courseId, code, name } the group belongs to; type: SESSION_TYPES value
export function toComponentGroup(group, course, type) {
  if (!group) return null
  const number = group.groupNumber ?? null
  const numbers = type === SESSION_TYPES.LECTURE ? { groupNumber: number } : type === SESSION_TYPES.LAB ? { labNumber: number } : { tutorialNumber: number }
  const sessions = (group.meetings ?? []).map((meeting) =>
    toScheduleSession({ ...meeting, type, id: `${course.code}-${type}-${number}-${meeting.day}-${meeting.slot}` }, course, numbers))
  return {
    id: String(group.groupId ?? group._id ?? group.id),
    groupNumber: number,
    type,
    label: groupLabel(type, number, number),
    sessions,
    maximumCapacity: group.maximumCapacity ?? null,
    assignedStudentCount: group.assignedStudentCount ?? null,
    remainingCapacity: group.remainingCapacity ?? null,
  }
}

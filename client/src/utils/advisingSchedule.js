// Pure #62–80 adapters. Catalogue, offering and opaque meeting IDs stay distinct.
export const idOf = (value) => (value == null ? null : String(value._id ?? value.id ?? value))
const DAY_KEYS = { saturday: 'SAT', sunday: 'SUN', monday: 'MON', tuesday: 'TUE', wednesday: 'WED', thursday: 'THU' }
export const COMPONENTS = ['LECTURE', 'TUTORIAL', 'LAB']
export const componentLabel = (type) => type[0] + type.slice(1).toLowerCase()
export function toBuilderMeeting(raw, course = {}) {
  return {
    ...raw,
    id: raw.slotId,
    slotId: raw.slotId,
    offeringId: idOf(raw.offeringId ?? course.offeringId),
    courseId: idOf(course.courseId),
    day: DAY_KEYS[String(raw.day).toLowerCase()] ?? String(raw.day).toUpperCase(),
    slot: Number(raw.slot),
    type: String(raw.componentType ?? raw.type).toUpperCase(),
    weekPattern: raw.weekPattern ?? 'EVERY_WEEK',
    code: course.code,
    name: course.name,
    roomId: idOf(raw.room),
    room: raw.roomLocation ?? (typeof raw.room === 'object' ? raw.room?.location : null),
    instructors: raw.instructors ?? (raw.instructor ? [raw.instructor] : []),
    remaining: raw.remainingCapacity,
  }
}
export function toBuilderCourse(raw) {
  const course = { ...raw, courseId: idOf(raw.courseId), offeringId: idOf(raw.offeringId) }
  return { ...course, slots: (raw.slots ?? []).map((slot) => toBuilderMeeting(slot, course)) }
}
export function toBuilderResponse(data) {
  if (!data?.schedule) return null
  const raw = data.schedule
  const courses = (raw.courses ?? []).map(toBuilderCourse)
  return {
    ...raw,
    id: idOf(raw),
    studentId: idOf(raw.student),
    academicTermId: idOf(raw.academicTerm),
    status: raw.status ?? 'DRAFT',
    revision: raw.revision ?? 0,
    courses,
    selectedMeetings: raw.selectedMeetings ?? [],
    sessions: courses.flatMap((course) => course.slots.filter((slot) => !slot.unavailable && slot.day && slot.slot)),
    creditHours: data.creditHours ?? data.validation?.creditHours ?? null,
    validation: data.validation ?? { valid: false, issues: [] },
    ...(Object.hasOwn(data, 'preferences') ? { preferences: data.preferences } : {}),
  }
}
export function toCourseOptions(data) {
  return {
    mandatory: (data.mandatory ?? []).map((course) => ({ ...toBuilderCourse(course), mandatory: true })),
    nonMandatory: (data.nonMandatory ?? []).map(toBuilderCourse),
    elective: (data.elective ?? []).map(toBuilderCourse),
    electiveRequirement: data.electiveRequirement ?? null,
  }
}
export function requiredMeetings(hours) {
  return hours == null ? null : { weekly: Math.floor(hours / 2), alternating: hours % 2, total: Math.floor(hours / 2) + (hours % 2) }
}
export function componentProgress(course, slots = course.slots ?? []) {
  return COMPONENTS.flatMap((type) => {
    const required = requiredMeetings(course[`${type.toLowerCase()}Hours`])
    if (!required || required.total === 0) return []
    const meetings = slots.filter((slot) => slot.type === type && !slot.unavailable)
    const weekly = meetings.filter((slot) => slot.weekPattern === 'EVERY_WEEK').length
    const alternating = meetings.length - weekly
    return [{ type, required, meetings, weekly, alternating, complete: weekly === required.weekly && alternating === required.alternating }]
  })
}
export function proposedSlotIds(course, selected, clicked, replacementId = null) {
  if (selected.some((slot) => slot.slotId === clicked.slotId)) return selected.filter((slot) => slot.slotId !== clicked.slotId).map((slot) => slot.slotId)
  const required = requiredMeetings(course[`${clicked.type.toLowerCase()}Hours`])
  const target = replacementId ?? (required?.total === 1 ? selected.find((slot) => slot.type === clicked.type)?.slotId : null)
  return [...selected.filter((slot) => slot.slotId !== target).map((slot) => slot.slotId), clicked.slotId]
}
export function previewCourse(schedule, course, slots) {
  const others = schedule.courses.filter((item) => item.offeringId !== course.offeringId)
  const courses = slots.length ? [...others, { ...course, slots }] : others
  return { ...schedule, courses, sessions: courses.flatMap((item) => item.slots.filter((slot) => !slot.unavailable && slot.day && slot.slot)) }
}

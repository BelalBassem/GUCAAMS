import { idOf } from './advisingSchedule.js'

export function toExtraHoursRequest(raw) {
  const person = (value) => value && { ...value, id: idOf(value) }
  return { ...raw, id: idOf(raw), draftId: idOf(raw.draftId), student: person(raw.student), advisor: person(raw.advisor),
    academicTerm: raw.academicTerm && { ...raw.academicTerm, id: idOf(raw.academicTerm) },
    courses: (raw.courses ?? []).map((line) => ({ ...line, courseId: idOf(line.courseId), offeringId: idOf(line.offeringId) })),
    decision: raw.decision && { ...raw.decision, decidedBy: person(raw.decision.decidedBy) }, isPaid: raw.isPaid === true }
}

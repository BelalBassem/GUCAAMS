import { ROLES } from '../utils/roles.js'
import { actor, ADVISORS, nextId, now, studentRef } from './mockServer.js'

// Fake schedule activity history (services/activityService.js, Belal).
// The other fakes add an entry for each schedule action through recordActivity.

const COORDINATOR = { id: 'u-coordinator', fullName: 'Dr. Karim Nabil', email: 'karim.nabil@guc.edu.eg', role: ROLES.COORDINATOR }
const MONA = { ...ADVISORS.mona, role: ROLES.ADVISOR }
const AHMED = { ...ADVISORS.ahmed, role: ROLES.ADVISOR }

const entry = (studentId, action, version, staff, at, reason = null) => ({ _id: nextId('act'), student: studentRef(studentId), action, version, staff, at, reason })

const ENTRIES = [
  entry('u-advising', 'DRAFT_CREATED', 1, MONA, '2026-10-12T10:05:00+03:00'),
  entry('u-advising', 'DRAFT_SAVED', 2, MONA, '2026-10-12T10:40:00+03:00'),
  entry('u-advising', 'READY_FOR_REVIEW', 3, MONA, '2026-10-13T09:15:00+03:00'),
  entry('stu-draft', 'DRAFT_CREATED', 1, AHMED, '2026-10-10T12:00:00+03:00'),
  entry('stu-draft', 'READY_FOR_REVIEW', 2, AHMED, '2026-10-11T13:20:00+03:00'),
  entry('stu-draft', 'PROCESSED', 3, COORDINATOR, '2026-10-14T11:00:00+03:00'),
  entry('stu-draft', 'REOPENED', 4, COORDINATOR, '2026-10-16T15:30:00+03:00', 'Her makeup result changed: CSEN 301 is passed and has to come off the schedule.'),
  entry('stu-draft', 'DRAFT_SAVED', 5, AHMED, '2026-10-17T10:10:00+03:00'),
]

// Newest first.
export function listActivity({ studentId } = {}) {
  return { entries: ENTRIES.filter((item) => !studentId || item.student.id === studentId).sort((a, b) => b.at.localeCompare(a.at)) }
}

export function recordActivity(studentId, action, version, reason = null) {
  ENTRIES.push({ _id: nextId('act'), student: studentRef(studentId), action, version, staff: actor(), at: now(), reason })
}

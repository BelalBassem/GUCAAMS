import { scheduleStatusOf } from './advisingSchedules.js'
import { creditAllowance } from './extraHours.js'
import { mockStudent } from './mockServer.js'

// Fake advising summary (services/advisingSummaryService.js, Mazen).
// Rules (59): allowance 34 h semesters 3-4, 30 h 5-6, 28 h 7, 24 h from 8;
// probation 25% less, rounded up, never increased. Bachelor eligibility: all
// semester 1-6 courses and all English including RPW; one or two failed
// semester 1-6 courses are still eligible. Everything here is system-derived.

const BASE = (semester) => (semester <= 4 ? 34 : semester <= 6 ? 30 : semester === 7 ? 28 : 24)

export function getSummary(studentId) {
  const student = mockStudent(studentId)
  return {
    advisingReasons: student.advisingReasons,
    allowance: { semester: student.semester, base: BASE(student.semester), probation: student.probation, allowed: creditAllowance(student.semester, student.probation) },
    scheduleStatus: scheduleStatusOf(studentId),
    bachelorEligibility: { eligible: student.bachelorMissing.length === 0, missing: student.bachelorMissing },
  }
}

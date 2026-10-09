import apiClient from './apiClient.js'
import { toServerCohort } from './templateService.js'

// Cohort transactions may include standing recalculation and wait for a grade
// writer. Keep waiting for their outcome beyond the general 15-second timeout.
const COHORT_TIMEOUT = 90000

// Contract status for every function in this file: agreed with Belal, read
// from server/controllers/generatedScheduleAssignmentService.js on 8 Oct 2026.
// Every function calls the server. The endpoints are for coordinators only.
//
// Students are assigned by the server, a whole cohort (a term, a major and a
// semester) at a time (req 30): every active normal student of the major and
// semester gets a lecture group and one of its tutorial groups, the emptiest
// first, up to 80% of each group's seats. Advising students are not assigned
// here. The first assignment publishes the cohort's schedules, which can't be
// changed from then on, even after every student is unassigned: the cohort's
// schedules are deleted and generated again instead.

// GET /schedule-assignments?academicTermId=&majorId=&semesterNumber=
// Takes:    { termId, majorId, semester }
// Server:   { assignments: [{ _id, student: { _id, fullName, email, studentId }, groupNumber, tutorialNumber }],
//             assignedCount, publicationStatus ('draft' | 'published'), capacities, normalCapacities },
//           by group, tutorial number and student
// Returns:  { assignments: [{ id, studentId (User id), fullName, studentNumber ('64-12345'), email, groupNumber, tutorialNumber }],
//             published,            the cohort's schedules are published
//             seats: { LECTURE, TUTORIAL } }   the most students assigned to a lecture group and to a tutorial group
// Errors:   404 the term or major doesn't exist
export async function getCohortAssignments(cohort) {
  const { data } = await apiClient.get('/schedule-assignments', { params: toServerCohort(cohort), timeout: COHORT_TIMEOUT })
  return {
    assignments: data.assignments.map((assignment) => ({
      id: String(assignment._id),
      studentId: String(assignment.student?._id ?? assignment.student),
      fullName: assignment.student?.fullName ?? 'Unknown student',
      studentNumber: assignment.student?.studentId ?? '',
      email: assignment.student?.email ?? '',
      groupNumber: assignment.groupNumber,
      tutorialNumber: assignment.tutorialNumber,
    })),
    published: data.publicationStatus === 'published',
    seats: { LECTURE: data.normalCapacities.LECTURE, TUTORIAL: Math.min(data.normalCapacities.TUTORIAL, data.normalCapacities.LAB) },
  }
}

// POST /schedule-assignments
// Assigns every active normal student of the cohort who has no group yet, and
// publishes the cohort's schedules (req 30). Students already assigned keep
// their group. All of them are assigned, or none.
// Request:  { academicTermId, majorId, semesterNumber }
// Server:   201 (200 when nobody new was assigned) { assignments, studentCount, assignedCount, unchangedCount,
//           totalAssignedCount, publicationStatus, capacities, normalCapacities }
// Returns:  { assigned (new), unchanged, total, students (active normal students of the cohort) }
// Errors:   409 with a code: LECTURES_REQUIRED or TUTORIALS_REQUIRED the cohort's schedules are not all
//           generated; NORMAL_CAPACITY_EXCEEDED not enough seats within the 80% limit;
//           STUDENT_ALREADY_ASSIGNED a student has a group in another cohort of the term;
//           also 409 when a schedule no longer fits its offerings, instructors or rooms.
export async function assignCohort(cohort) {
  const { data } = await apiClient.post('/schedule-assignments', toServerCohort(cohort), { timeout: COHORT_TIMEOUT })
  return { assigned: data.assignedCount, unchanged: data.unchangedCount, total: data.totalAssignedCount, students: data.studentCount }
}

// DELETE /schedule-assignments/cohort?academicTermId=&majorId=&semesterNumber=
// DELETE /schedule-assignments/:studentId?academicTermId=&majorId=&semesterNumber=   (studentId is the User id)
// Removes every student of the cohort from their groups, or one student. The
// schedules stay published.
// Takes:    the cohort, and a student's User id to remove that student only
// Server:   { deletedCount }
// Returns:  { removed }
export async function unassignCohort(cohort, studentId) {
  const { data } = await apiClient.delete(`/schedule-assignments/${studentId ?? 'cohort'}`, { params: toServerCohort(cohort), timeout: COHORT_TIMEOUT })
  return { removed: data.deletedCount }
}

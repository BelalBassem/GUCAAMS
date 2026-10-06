import apiClient from './apiClient.js'

// Contract status: agreed with Habiba (read from
// server/controllers/academicRecordController.js). Calls the server.
//
//   history:
//     { studentId,          the User id the history was asked for
//       advisor,            { fullName, email }, or null
//       gpa,                null today: the server does not calculate it yet
//       completedHours, remainingHours, currentSemester,
//       completed: [{ code, name, term ('Winter 2026'), grade }],
//       current:   [{ code, name, term }],
//       remaining: [{ code, name, creditHours,
//                     prerequisites,      [course codes], or null when the server sent ids only
//                     prerequisiteCount,
//                     offeringSeasons }]  SEASONS values
//     }
// The major is not in the history: the server sends its id here, and the name
// is already on the student (studentService) and on the signed-in user.

const OBJECT_ID = /^[a-f0-9]{24}$/i

// A prerequisite arrives as a Course id today; as a course or a code once the
// server populates it.
const toCode = (prerequisite) => {
  const code = typeof prerequisite === 'string' ? prerequisite : prerequisite?.code
  return code && !OBJECT_ID.test(code) ? code : null
}

function toRemaining(course) {
  const codes = (course.prerequisites ?? []).map(toCode)
  return {
    code: course.code,
    name: course.name,
    creditHours: course.creditHours,
    prerequisites: codes.every(Boolean) ? codes : null,
    prerequisiteCount: codes.length,
    // 'Winter', 'Spring' or 'Summer': the first word of each term the course is offered in.
    offeringSeasons: (course.offeringSeasons ?? []).map((season) => String(season).toUpperCase()),
  }
}

// GET /academic-history/:studentId   (User id)
// A student's academic history (req 54). An advising student may read only
// their own; advisors and coordinators may read any student's.
// Server:   { student: { fullName, studentId, major (id), currentSemester, assignedAdvisor: { fullName, email } | null,
//                        completedHours, remainingCreditHours, gpa (null) },
//             history: { completed: [{ code, name, term, grade, status }], inProgress: [{ code, name, term, status }],
//                        remaining: [{ code, name, creditHours, prerequisites: [Course id], offeringSeasons }] } }
// Returns:  history
// Errors:   403 another student's history, or a role that may not read it;
//           404 the student, or the student's major, doesn't exist
export async function getAcademicHistory(studentId) {
  const { data } = await apiClient.get(`/academic-history/${studentId}`)
  const { student, history } = data
  return {
    studentId,
    advisor: student.assignedAdvisor ?? null,
    gpa: student.gpa ?? null,
    completedHours: student.completedHours,
    remainingHours: student.remainingCreditHours,
    currentSemester: student.currentSemester ?? null,
    completed: history.completed.map((course) => ({ code: course.code, name: course.name, term: course.term, grade: course.grade ?? null })),
    current: history.inProgress.map((course) => ({ code: course.code, name: course.name, term: course.term })),
    remaining: history.remaining.map(toRemaining),
  }
}

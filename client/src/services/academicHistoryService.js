import apiClient, { ApiError } from './apiClient.js'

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
    electiveProgress: data.electiveProgress ?? null,
    advisor: student.assignedAdvisor ?? null,
    gpa: student.gpa ?? null,
    completedHours: student.completedHours,
    remainingHours: student.remainingCreditHours,
    currentSemester: student.currentSemester ?? null,
    completed: history.completed.map((course) => ({ ...course, grade: course.grade ?? null })),
    current: history.inProgress.map((course) => ({ code: course.code, name: course.name, term: course.term })),
    remaining: history.remaining.map(toRemaining),
  }
}

//   transcript:
//     { studentId,
//       years: [{ id ('2025/2026'), label }],   attended academic years, newest first
//       results: { winter, spring, summerRound1, summerRound2, springMakeup, summerMakeup }
//     }   each an array of { id, code, name, creditHours, grade }; all empty when no year was asked for

// GET /academic-history/transcript/:studentId?academicYear=YYYY/YYYY   (User id)
// A student's attended academic years and the results of one of them (req 55).
// Without academicYear only `years` is filled. An advising student may read
// only their own; advisors and coordinators may read any student's.
// Server:   { studentId, years: [{ id, label }], selectedYearResults: { winter: [...], ... } }
// Returns:  transcript
// Errors:   403 another student's transcript, or a role that may not read it
export async function getTranscript(studentId, academicYear) {
  const { data } = await apiClient.get(`/academic-history/transcript/${studentId}`, { params: academicYear ? { academicYear } : undefined })
  return { studentId: String(data.studentId), years: data.years, results: data.selectedYearResults }
}

// GET /academic-history/transcript/pdf/:studentId?academicYear=YYYY/YYYY
// The PDF of one academic year's transcript, produced by the server (req 56).
// Returns:  Blob (application/pdf)
// Errors:   400 no academic year, or the student has no records in it; 403 as getTranscript; 404 no such student
export async function downloadTranscriptPdf(studentId, academicYear) {
  try {
    const { data } = await apiClient.get(`/academic-history/transcript/pdf/${studentId}`, { params: { academicYear }, responseType: 'blob' })
    return data
  } catch (error) {
    // A refusal arrives as a Blob too, so the server's reason has to be read out of it.
    const body = error.cause?.response?.data
    if (body instanceof Blob) {
      const reason = await body.text().then((text) => JSON.parse(text).error).catch(() => null)
      if (reason) throw new ApiError({ message: reason, status: error.status, cause: error.cause })
    }
    throw error
  }
}

// GET /students/:studentId/mandatory-courses   (User id)
// An advising student's mandatory-course candidates (req 61): the courses of
// their major recommended at least two semesters earlier, with a failed latest
// result or no actual attempt. Courses in the assigned current schedule are excluded;
// pending ungraded registrations alone do not hide the backlog. Advisors in the advising system
// and coordinators only.
// Server:   { failedCourses: [{ id, code, name, grade (latest effective result) }], unattendedCourses: [{ id, code, name }] }
// Returns:  the same; the server sends no credit hours
// Errors:   400 not an advising student; 403 a role that may not read it; 404 no such student;
//           409 the student's major, semester, attempt chronology or final grade is missing or invalid
export async function getMandatoryCourses(studentId) {
  const { data } = await apiClient.get(`/students/${studentId}/mandatory-courses`)
  return { failedCourses: data.failedCourses ?? [], unattendedCourses: data.unattendedCourses ?? [], electiveProgress: data.electiveProgress ?? null }
}

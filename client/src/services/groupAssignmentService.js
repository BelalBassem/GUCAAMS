import { majorCode } from '../utils/formatters.js'
import { STUDENT_TYPES } from '../utils/roles.js'
import { ACCOUNT_STATUS } from '../utils/statuses.js'
import { DAYS } from '../utils/timetable.js'
import apiClient, { ApiError } from './apiClient.js'
import { getTemplates } from './templateService.js'

// Contract status for every function in this file: agreed with Mazen (read
// from server/controllers/standardScheduleAssignmentController.js) and Karam
// (the student list, server/controllers/userController.js). Every function
// calls the server. All endpoints here are open to coordinators.
//
//   group (the study group of one schedule template):
//     { templateId, major (code), semester, group ('T7'), status ('DRAFT' | 'PUBLISHED'),
//       assigned,           students whose schedule comes from its template
//       capacity,           seats in all: assigned plus what its fullest lecture,
//                           tutorial or lab group has left; null until the
//                           template is published, when no seats can be counted
//       daysOff: ['TUE'] }  days with no session
//   student:
//     { id (User id), fullName, email, studentId, major (code), semester,
//       group }             'T7', or null when not assigned in this term

// GET /users/students
// Every student, both types and active or not. Assigning needs an active
// normal student, so only those are returned.
// Server:   [{ id, fullName, email, studentId, studentType ('NORMAL' | 'ADVISING'), major (name),
//             majorId, currentSemester, accountStatus ('ACTIVE' | 'INACTIVE'), ... }]
async function getNormalStudents() {
  const { data } = await apiClient.get('/users/students')
  return data.filter((student) => student.studentType === STUDENT_TYPES.NORMAL && student.accountStatus === ACCOUNT_STATUS.ACTIVE)
}

// GET /schedule-assignments?termId=
// Who is in which group in a term.
// Server:   { templates: [...], assignments: [{ scheduleId, studentId (User id), templateId, studyGroupNumber, status }] }
// Returns:  the study group number by student id
async function getGroupNumbers(termId) {
  const { data } = await apiClient.get('/schedule-assignments', { params: { termId } })
  return new Map(data.assignments.map((assignment) => [String(assignment.studentId), assignment.studyGroupNumber]))
}

const toGroup = (template) => ({
  templateId: template.id,
  major: template.major,
  semester: template.semester,
  group: template.group,
  status: template.status,
  assigned: template.assignedStudents,
  capacity: template.remainingSeats === null ? null : template.assignedStudents + template.remainingSeats,
  daysOff: DAYS.map((day) => day.key).filter((day) => !template.sessions.some((session) => session.day === day)),
})

// The normal students and the standard schedule groups of a term (req 30).
// Reads the term's templates (templateService.getTemplates), GET /users/students
// and GET /schedule-assignments?termId=.
// Returns:  { groups: [group], students: [student] }
export async function getGroupAssignments(termId) {
  const [{ templates }, students, groupNumbers] = await Promise.all([getTemplates(termId), getNormalStudents(), getGroupNumbers(termId)])
  return {
    groups: templates.map(toGroup),
    students: students.map((student) => {
      const number = groupNumbers.get(String(student.id))
      return {
        id: student.id,
        fullName: student.fullName,
        email: student.email,
        studentId: student.studentId,
        major: majorCode(student.major),
        semester: student.currentSemester,
        group: number ? `T${number}` : null,
      }
    }),
  }
}

// POST /schedule-assignments   { studentId (User id), templateId }
// Assigns or reassigns normal students to a standard schedule group (req 30).
// Each student's processed schedule then comes from that group's published
// template. The server takes one student at a time, so one request is sent
// per student, in order.
// Takes:    { termId, templateId, students: [{ id, fullName }] }
// Server:   201 { schedule, unchanged: false } for a first assignment, 200 for a move
// Returns:  the term's groups and students (as getGroupAssignments)
// Errors:   409 the template is not published or not complete, a group it holds
//           has no seat left, or the student's major or semester doesn't match;
//           404 the student doesn't exist. When some students are refused the
//           others stay assigned, and the message names each one refused and why.
export async function assignStudentsToGroup({ termId, templateId, students }) {
  const refused = []
  for (const student of students) {
    try {
      await apiClient.post('/schedule-assignments', { studentId: student.id, templateId })
    } catch (error) {
      refused.push({ student, error })
    }
  }
  if (refused.length) {
    const reasons = refused.map(({ student, error }) => `${student.fullName}: ${error.message}`).join('; ')
    const message = students.length === 1 ? refused[0].error.message : `${students.length - refused.length} of ${students.length} were assigned. Not assigned: ${reasons}.`
    throw new ApiError({ message, status: refused[0].error.status, cause: refused[0].error })
  }
  return getGroupAssignments(termId)
}

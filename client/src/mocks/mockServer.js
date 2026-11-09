import { ApiError, readSession } from '../services/apiClient.js'
import { ROLES } from '../utils/roles.js'
import { dayLabel } from '../utils/timetable.js'

// Shared pieces of the Sprint 2 fake endpoints (VITE_USE_MOCKS=true).
//
// Each mocks/<area>.js file keeps its data in memory and answers the way the
// proposed endpoint in services/<area>Service.js would: in the server's
// shape, or by throwing refuse(...) the way the server would refuse. Changes
// last until the page is reloaded. Services call them through mockRequest()
// from apiClient.js and pass the answer through their real adapter.

// Throws what the server would answer for a refused request:
// refuse(409, 'SEAT_TAKEN', 'Group T12 has no seats left.', { ...extra body })
export function refuse(status, code, message, details = {}) {
  throw new ApiError({ message, status, code, details: { error: message, code, ...details } })
}

export const now = () => new Date().toISOString()

let counter = 1000
export const nextId = (prefix) => `${prefix}-${(counter += 1)}`

// The signed-in staff member as an entry's author: { id, fullName, email, role }.
export function actor() {
  const user = readSession()?.user
  return user
    ? { id: String(user.id), fullName: user.fullName ?? 'You', email: user.email ?? '', role: user.role }
    : { id: 'u-advisor', fullName: 'Dr. Mona Khalil', email: 'mona.khalil@guc.edu.eg', role: ROLES.ADVISOR }
}

export const ADVISORS = {
  mona: { id: 'u-advisor', fullName: 'Dr. Mona Khalil', email: 'mona.khalil@guc.edu.eg' },
  ahmed: { id: 'adv-ahmed', fullName: 'Dr. Ahmed Fathy', email: 'ahmed.fathy@guc.edu.eg' },
}

// Advising students the fixtures are about. The ids match the dev tab preview
// (/dev/student-tab/:tab/:studentId); any other id is a student with no
// Sprint 2 data yet. Youssef has approved extra hours to pay and a schedule
// in student review; Malak has a draft with a clash; Nour is on probation in
// semester 8 (allowance 18, no extra hours); Farah only has a slot change.
// bachelorMissing: what keeps the student from the bachelor project (60).
export const MOCK_STUDENTS = {
  'u-advising': { id: 'u-advising', fullName: 'Youssef Adel', studentId: '61-10233', email: 'youssef.adel@student.guc.edu.eg', major: 'CS', semester: 5, probation: false, advisor: ADVISORS.mona, advisingReasons: ['FAILED_COURSES', 'UNATTENDED_COURSES'], bachelorMissing: ['Research Paper Writing (RPW) is not passed', 'Three semester 1-6 courses are not passed (one or two would still be eligible)'] },
  'stu-draft': { id: 'stu-draft', fullName: 'Malak Ehab', studentId: '61-07764', email: 'malak.ehab@student.guc.edu.eg', major: 'CS', semester: 7, probation: false, advisor: ADVISORS.ahmed, advisingReasons: ['FAILED_COURSES'], bachelorMissing: [] },
  'stu-none': { id: 'stu-none', fullName: 'Nour Samir', studentId: '61-08417', email: 'nour.samir@student.guc.edu.eg', major: 'CS', semester: 8, probation: true, advisor: ADVISORS.mona, advisingReasons: ['PROBATION'], bachelorMissing: [] },
  'stu-farah': { id: 'stu-farah', fullName: 'Farah Nabil', studentId: '61-10981', email: 'farah.nabil@student.guc.edu.eg', major: 'CS', semester: 5, probation: false, advisor: ADVISORS.ahmed, advisingReasons: ['UNATTENDED_COURSES'], bachelorMissing: ['Research Paper Writing (RPW) is not passed'] },
}

// The student a fixture is about, as the server would embed it.
export function studentRef(studentId) {
  const student = mockStudent(studentId)
  return { id: student.id, fullName: student.fullName, studentId: student.studentId, email: student.email }
}

export function mockStudent(studentId) {
  return MOCK_STUDENTS[studentId] ?? { id: studentId, fullName: 'Advising student', studentId: '00-00000', email: '', major: 'CS', semester: 5, probation: false, advisor: ADVISORS.mona, advisingReasons: [], bachelorMissing: [] }
}

// The demo student behind the "/me" endpoints, whoever is signed in.
export const ME_ADVISING = 'u-advising'

// Sessions in the page's shape (mocks/timetable.js) back to the server's
// timetable shape: [{ courseCode, courseName, slots: [{ meetings: [...] }] }].
export function serverTimetable(sessions) {
  const courses = new Map()
  for (const session of sessions) {
    if (!courses.has(session.code)) courses.set(session.code, { courseCode: session.code, courseName: session.name, slots: [{ meetings: [] }] })
    const number = Number(String(session.group ?? '').replace(/^\D+/, '')) || null
    courses.get(session.code).slots[0].meetings.push({
      type: session.type,
      day: dayLabel(session.day),
      slot: session.slot,
      room: session.room,
      weekPattern: session.weekPattern,
      groupNumber: session.type === 'LECTURE' ? number : null,
      tutorialNumber: session.type === 'LECTURE' ? null : number,
    })
  }
  return [...courses.values()]
}

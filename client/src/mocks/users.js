import { ROLES, STUDENT_TYPES } from '../utils/roles.js'
import { ACADEMIC_STANDING, ADVISING_STATUS, NORMAL_STATUS } from '../utils/statuses.js'

// One sample person per role. Signing in is real now, so these are no longer
// accounts: they only name whose fixtures (schedules, preferences) a page gets
// while its endpoint is not delivered (VITE_USE_MOCKS=true).
export const MOCK_USERS = [
  {
    id: 'u-student',
    fullName: 'Salma Farouk',
    email: 'salma.farouk@student.guc.edu.eg',
    role: ROLES.NORMAL_STUDENT,
    studentId: '64-12345',
    studentType: STUDENT_TYPES.NORMAL,
    major: 'CS',
    semester: 5,
    group: 'T7',
    academicStanding: ACADEMIC_STANDING.GOOD_STANDING,
    scheduleStatus: NORMAL_STATUS.SCHEDULE_ASSIGNED,
    advisor: null,
  },
  {
    id: 'u-advising',
    fullName: 'Youssef Adel',
    email: 'youssef.adel@student.guc.edu.eg',
    role: ROLES.ADVISING_STUDENT,
    studentId: '61-10233',
    studentType: STUDENT_TYPES.ADVISING,
    major: 'CS',
    semester: 5,
    group: 'T12',
    academicStanding: ACADEMIC_STANDING.PROBATION,
    scheduleStatus: ADVISING_STATUS.READY_FOR_STUDENT_REVIEW,
    advisor: { fullName: 'Dr. Mona Khalil', email: 'mona.khalil@guc.edu.eg' },
  },
  { id: 'u-advisor', fullName: 'Dr. Mona Khalil', email: 'mona.khalil@guc.edu.eg', role: ROLES.ADVISOR },
  { id: 'u-coordinator', fullName: 'Dr. Karim Nabil', email: 'karim.nabil@guc.edu.eg', role: ROLES.COORDINATOR },
  { id: 'u-admin', fullName: 'Hana Mostafa', email: 'hana.mostafa@guc.edu.eg', role: ROLES.ADMINISTRATOR },
]

// Fixtures are keyed by the ids above. The signed-in account gets the fixtures
// of the sample person with the same role.
export const mockUserIdFor = (user) => MOCK_USERS.find((mockUser) => mockUser.role === user?.role)?.id

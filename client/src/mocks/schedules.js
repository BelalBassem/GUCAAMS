import { ADVISING_STATUS, NORMAL_STATUS } from '../utils/statuses.js'
import { SESSION_TYPES } from '../utils/timetable.js'
import { SCHEDULE_DRAFT, SCHEDULE_T11, SCHEDULE_T7, SCHEDULE_T9 } from './timetable.js'

// Fixtures for services/scheduleService.js, keyed by the mock user's id.

const TERM = { season: 'WINTER', year: 2026 }

// Youssef's schedule once the advisor has fixed the Sunday clash and sent it for review.
const SCHEDULE_REVIEW = [
  ...SCHEDULE_DRAFT.filter((session) => !(session.code === 'MATH 301' && session.type === SESSION_TYPES.TUTORIAL)),
  { id: 'MON-2-MATH 301-TUTORIAL-T12', day: 'MON', slot: 2, code: 'MATH 301', name: 'Mathematics III', type: SESSION_TYPES.TUTORIAL, group: 'T12', room: 'C5.110' },
]

export const MOCK_SCHEDULES = {
  'u-student': {
    available: true,
    processed: true,
    status: NORMAL_STATUS.SCHEDULE_ASSIGNED,
    term: TERM,
    group: 'T7',
    updatedAt: '2026-10-01T14:20:00',
    sessions: SCHEDULE_T7,
    courses: [
      { code: 'CSEN 501', name: 'Database I', creditHours: 4, type: 'CORE', instructors: ['Dr. Nada Sherif'] },
      { code: 'CSEN 502', name: 'Theory of Computation', creditHours: 4, type: 'CORE', instructors: ['Dr. Tarek Mansour'] },
      { code: 'CSEN 503', name: 'Computer Networks', creditHours: 4, type: 'CORE', instructors: ['Dr. Amr Gamal'] },
      { code: 'DMET 502', name: 'Computer Graphics', creditHours: 4, type: 'ELECTIVE', instructors: ['Dr. Rania Aziz'] },
      { code: 'MATH 501', name: 'Numerical Analysis', creditHours: 4, type: 'CORE', instructors: ['Dr. Heba Fouad'] },
    ],
  },
  'u-advising': {
    available: true,
    processed: false,
    status: ADVISING_STATUS.READY_FOR_STUDENT_REVIEW,
    term: TERM,
    group: null,
    updatedAt: '2026-10-03T09:40:00',
    sessions: SCHEDULE_REVIEW,
    courses: [
      { code: 'CSEN 301', name: 'Data Structures and Algorithms', creditHours: 4, type: 'CORE', instructors: ['Dr. Slim Abdennadher', 'Dr. Wael Abouelsaadat'] },
      { code: 'CSEN 501', name: 'Database I', creditHours: 4, type: 'CORE', instructors: ['Dr. Nada Sherif'] },
      { code: 'DMET 502', name: 'Computer Graphics', creditHours: 4, type: 'ELECTIVE', instructors: ['Dr. Rania Aziz'] },
      { code: 'MATH 301', name: 'Mathematics III', creditHours: 4, type: 'CORE', instructors: ['Dr. Heba Fouad'] },
    ],
  },
}

// Groups a normal student could swap into, keyed by the mock user's id.
export const MOCK_SWAP_GROUPS = {
  'u-student': [
    { group: 'T9', sessions: SCHEDULE_T9 },
    { group: 'T11', sessions: SCHEDULE_T11 },
  ],
}

// What staff see on a student's Schedule tab, keyed by student id. A draft is
// visible to staff before the student may see it.
export const MOCK_STUDENT_SCHEDULES = {
  'u-student': { ...MOCK_SCHEDULES['u-student'], visibleToStudent: true, updatedBy: 'Dr. Karim Nabil' },
  'u-advising': { ...MOCK_SCHEDULES['u-advising'], visibleToStudent: true, updatedBy: 'Dr. Mona Khalil' },
  'stu-draft': {
    available: true,
    processed: false,
    status: ADVISING_STATUS.DRAFT,
    term: TERM,
    group: null,
    updatedAt: '2026-10-04T09:40:00',
    updatedBy: 'Dr. Mona Khalil',
    visibleToStudent: false,
    sessions: SCHEDULE_DRAFT,
    courses: MOCK_SCHEDULES['u-advising'].courses,
  },
}

// A student with nothing to show yet.
export const NO_SCHEDULE = {
  available: false,
  processed: false,
  status: ADVISING_STATUS.NOT_STARTED,
  term: TERM,
  group: null,
  updatedAt: null,
  sessions: [],
  courses: [],
}

import { dayLabel } from '../utils/timetable.js'

// Courses and their lecture, tutorial and lab groups for the schedule builder
// fakes (mocks/advisingSchedules.js). Server-shaped. CS, Winter 2026.
// Capacities follow Belal's handoff: 20 per lecture group, 10 per tutorial or lab.

const CAPACITY = { LECTURE: 20, TUTORIAL: 10, LAB: 10 }
const STAFF = { LECTURE: 'Dr. Haitham Ismail', TUTORIAL: 'Eng. Nada Ali', LAB: 'Eng. Omar Hany' }

// group(type, number, [[day, slot, room]], assigned)
const group = (code, type, number, meetings, assigned) => ({
  groupId: `${code.replace(' ', '')}-${type}-${number}`,
  groupNumber: number,
  meetings: meetings.map(([day, slot, room]) => ({ day: dayLabel(day), slot, room, weekPattern: 'EVERY_WEEK', instructors: [{ name: STAFF[type] }] })),
  maximumCapacity: CAPACITY[type],
  assignedStudentCount: assigned,
})

const course = (courseId, code, name, creditHours, type, extra = {}) => ({ courseId, code, name, creditHours, courseType: type, prerequisites: [], seasons: ['WINTER'], published: true, ...extra })

export const COURSES = [
  course('c-csen301', 'CSEN 301', 'Data Structures and Algorithms', 4, 'CORE', { prerequisites: ['CSEN 202'] }),
  course('c-math301', 'MATH 301', 'Mathematics III', 4, 'CORE', { prerequisites: ['MATH 203'] }),
  course('c-csen501', 'CSEN 501', 'Database I', 4, 'CORE', { prerequisites: ['CSEN 202'] }),
  course('c-csen503', 'CSEN 503', 'Computer Networks', 4, 'CORE'),
  course('c-dmet502', 'DMET 502', 'Computer Graphics', 4, 'CORE'),
  course('c-huma501', 'HUMA 501', 'Critical Thinking', 2, 'HUMA'),
  course('c-csen502', 'CSEN 502', 'Theory of Computation', 4, 'CORE', { prerequisites: ['MATH 301'] }),
  course('c-math501', 'MATH 501', 'Numerical Analysis', 4, 'CORE', { seasons: ['SPRING'] }),
  course('c-csen401', 'CSEN 401', 'Computer Organization', 4, 'CORE'),
  // Humanities a bachelor-project term may add (60).
  course('c-germ401', 'GERM 401', 'German IV', 2, 'HUMA', { seasons: ['WINTER', 'SPRING'] }),
  course('c-huma601', 'HUMA 601', 'Introduction to Management', 2, 'HUMA', { seasons: ['WINTER', 'SPRING'] }),
  course('c-huma602', 'HUMA 602', 'Project Management', 2, 'HUMA', { seasons: ['WINTER', 'SPRING'] }),
  course('c-huma690', 'HUMA 690', 'Seminar', 2, 'HUMA', { seasons: ['WINTER', 'SPRING'] }),
  course('c-bach001', 'BACH 001', 'Bachelor Project', 8, 'CORE', { seasons: ['WINTER', 'SPRING'] }),
]

export const courseById = (courseId) => COURSES.find((item) => item.courseId === courseId)
export const courseByCode = (code) => COURSES.find((item) => item.code === code)

// Why a course is left out of the eligible list, for the demo students.
export const PASSED = ['CSEN 202', 'MATH 203', 'CSEN 401']

// The groups of every component a course has. A course without a key has no
// such component (HUMA 501 has no lab).
export const GROUPS = {
  'c-csen301': {
    LECTURE: [group('CSEN 301', 'LECTURE', 2, [['SUN', 1, 'H12']], 14)],
    TUTORIAL: [group('CSEN 301', 'TUTORIAL', 12, [['MON', 1, 'C7.301']], 1), group('CSEN 301', 'TUTORIAL', 14, [['TUE', 1, 'C7.303']], 10), group('CSEN 301', 'TUTORIAL', 9, [['SAT', 4, 'C7.206']], 5)],
    LAB: [group('CSEN 301', 'LAB', 12, [['SUN', 4, 'C6.204']], 8), group('CSEN 301', 'LAB', 14, [['MON', 4, 'C6.204']], 2), group('CSEN 301', 'LAB', 9, [['TUE', 2, 'C6.206']], 0), group('CSEN 301', 'LAB', 7, [['THU', 5, 'C6.204']], 5), group('CSEN 301', 'LAB', 8, [['WED', 1, 'C6.206']], 10)],
  },
  'c-math301': {
    LECTURE: [group('MATH 301', 'LECTURE', 1, [['SAT', 3, 'H8']], 17)],
    TUTORIAL: [group('MATH 301', 'TUTORIAL', 12, [['SUN', 4, 'C5.110']], 9), group('MATH 301', 'TUTORIAL', 13, [['WED', 2, 'C5.112']], 4)],
  },
  'c-csen501': {
    LECTURE: [group('CSEN 501', 'LECTURE', 1, [['SAT', 1, 'H13']], 18)],
    TUTORIAL: [group('CSEN 501', 'TUTORIAL', 12, [['SAT', 2, 'C7.205']], 4), group('CSEN 501', 'TUTORIAL', 13, [['THU', 1, 'C7.207']], 7)],
    LAB: [group('CSEN 501', 'LAB', 12, [['THU', 2, 'C7.02']], 3), group('CSEN 501', 'LAB', 13, [['WED', 3, 'C7.02']], 6)],
  },
  'c-csen503': {
    LECTURE: [group('CSEN 503', 'LECTURE', 1, [['MON', 2, 'H13']], 12)],
    TUTORIAL: [group('CSEN 503', 'TUTORIAL', 7, [['MON', 3, 'C3.110']], 5), group('CSEN 503', 'TUTORIAL', 9, [['TUE', 3, 'C3.112']], 2)],
    LAB: [group('CSEN 503', 'LAB', 7, [['WED', 4, 'C6.110']], 4), group('CSEN 503', 'LAB', 9, [['WED', 5, 'C6.110']], 1)],
  },
  'c-dmet502': {
    LECTURE: [group('DMET 502', 'LECTURE', 1, [['SUN', 2, 'H14']], 15)],
    TUTORIAL: [group('DMET 502', 'TUTORIAL', 12, [['MON', 5, 'C7.104']], 6), group('DMET 502', 'TUTORIAL', 7, [['WED', 1, 'C7.104']], 3)],
    LAB: [group('DMET 502', 'LAB', 12, [['WED', 4, 'D4.101']], 3), group('DMET 502', 'LAB', 7, [['THU', 3, 'D4.101']], 5)],
  },
  'c-huma501': {
    LECTURE: [group('HUMA 501', 'LECTURE', 1, [['THU', 4, 'H2']], 11)],
    TUTORIAL: [group('HUMA 501', 'TUTORIAL', 1, [['THU', 5, 'C2.101']], 2)],
  },
  'c-germ401': { LECTURE: [group('GERM 401', 'LECTURE', 1, [['TUE', 4, 'C1.201']], 6)] },
  'c-huma601': { LECTURE: [group('HUMA 601', 'LECTURE', 1, [['TUE', 5, 'H3']], 9)] },
  'c-huma602': { LECTURE: [group('HUMA 602', 'LECTURE', 1, [['SAT', 5, 'H3']], 4)] },
  'c-huma690': { LECTURE: [group('HUMA 690', 'LECTURE', 1, [['MON', 5, 'C1.105']], 3)] },
  'c-bach001': {},
}

export const groupById = (courseId, type, groupId) => GROUPS[courseId]?.[type]?.find((item) => item.groupId === groupId) ?? null

// A group as the server sends it, with remaining seats worked out.
export const withSeats = (item) => item && { ...item, remainingCapacity: Math.max(0, item.maximumCapacity - item.assignedStudentCount) }

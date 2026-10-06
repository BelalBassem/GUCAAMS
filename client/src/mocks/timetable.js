import { SESSION_TYPES } from '../utils/timetable.js'

const { LECTURE, TUTORIAL, LAB } = SESSION_TYPES

const NAMES = {
  'CSEN 301': 'Data Structures and Algorithms',
  'CSEN 501': 'Database I',
  'CSEN 502': 'Theory of Computation',
  'CSEN 503': 'Computer Networks',
  'DMET 502': 'Computer Graphics',
  'MATH 301': 'Mathematics III',
  'MATH 501': 'Numerical Analysis',
}

const s = (day, slot, code, type, group, room, remaining) => ({
  id: `${day}-${slot}-${code}-${type}-${group}`,
  day,
  slot,
  code,
  name: NAMES[code],
  type,
  group,
  room,
  remaining,
})

// Lectures are shared by every group of CS semester 5.
const LECTURES = [
  s('SAT', 1, 'CSEN 501', LECTURE, 'L1', 'H13'),
  s('SAT', 3, 'MATH 501', LECTURE, 'L2', 'H2'),
  s('SUN', 1, 'CSEN 502', LECTURE, 'L1', 'H12'),
  s('SUN', 2, 'DMET 502', LECTURE, 'L1', 'H14'),
  s('MON', 2, 'CSEN 503', LECTURE, 'L1', 'H13'),
]

// Group T7: day off Tuesday.
export const SCHEDULE_T7 = [
  ...LECTURES,
  s('SAT', 2, 'CSEN 501', TUTORIAL, 'T7', 'C7.201'),
  s('SUN', 4, 'CSEN 502', TUTORIAL, 'T7', 'C6.204'),
  s('MON', 3, 'CSEN 503', TUTORIAL, 'T7', 'C3.110'),
  s('MON', 4, 'MATH 501', TUTORIAL, 'T7', 'C5.112'),
  s('WED', 1, 'DMET 502', TUTORIAL, 'T7', 'C7.104'),
  s('WED', 3, 'CSEN 501', LAB, 'P7', 'C7.02'),
  s('WED', 4, 'CSEN 503', LAB, 'P7', 'C6.110'),
  s('THU', 2, 'DMET 502', LAB, 'P7', 'D4.101'),
]

// Group T9: same courses, day off Thursday.
export const SCHEDULE_T9 = [
  ...LECTURES,
  s('SAT', 4, 'CSEN 501', TUTORIAL, 'T9', 'C7.203'),
  s('MON', 3, 'DMET 502', TUTORIAL, 'T9', 'C7.106'),
  s('TUE', 1, 'CSEN 502', TUTORIAL, 'T9', 'C6.201'),
  s('TUE', 2, 'MATH 501', TUTORIAL, 'T9', 'C5.114'),
  s('TUE', 3, 'CSEN 503', TUTORIAL, 'T9', 'C3.112'),
  s('WED', 2, 'CSEN 501', LAB, 'P9', 'C7.02'),
  s('WED', 3, 'CSEN 503', LAB, 'P9', 'C6.110'),
  s('WED', 4, 'DMET 502', LAB, 'P9', 'D4.101'),
]

// Group T11: same courses, days off Tuesday and Wednesday.
export const SCHEDULE_T11 = [
  ...LECTURES,
  s('SAT', 2, 'MATH 501', TUTORIAL, 'T11', 'C5.116'),
  s('SUN', 3, 'CSEN 501', TUTORIAL, 'T11', 'C7.207'),
  s('SUN', 4, 'DMET 502', TUTORIAL, 'T11', 'C7.108'),
  s('MON', 1, 'CSEN 502', TUTORIAL, 'T11', 'C6.203'),
  s('MON', 3, 'CSEN 503', TUTORIAL, 'T11', 'C3.114'),
  s('THU', 1, 'CSEN 501', LAB, 'P11', 'C7.02'),
  s('THU', 2, 'CSEN 503', LAB, 'P11', 'C6.110'),
  s('THU', 3, 'DMET 502', LAB, 'P11', 'D4.101'),
]

// A draft with one clash (Sunday, slot 4) and remaining capacities, for edit mode.
export const SCHEDULE_DRAFT = [
  s('SAT', 1, 'CSEN 501', LECTURE, 'L1', 'H13'),
  s('SAT', 2, 'CSEN 501', TUTORIAL, 'T12', 'C7.205', 6),
  s('SAT', 3, 'MATH 301', LECTURE, 'L1', 'H8'),
  s('SUN', 1, 'CSEN 301', LECTURE, 'L2', 'H12'),
  s('SUN', 2, 'DMET 502', LECTURE, 'L1', 'H14'),
  s('SUN', 4, 'CSEN 301', LAB, 'P12', 'C6.204', 2),
  s('SUN', 4, 'MATH 301', TUTORIAL, 'T12', 'C5.110', 0),
  s('MON', 1, 'CSEN 301', TUTORIAL, 'T12', 'C7.301', 9),
  s('MON', 3, 'DMET 502', TUTORIAL, 'T12', 'C7.104', 4),
  s('WED', 4, 'DMET 502', LAB, 'P12', 'D4.101', 7),
]

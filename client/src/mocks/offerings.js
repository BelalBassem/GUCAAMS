import { PUBLICATION_STATUS } from '../utils/statuses.js'
import { DAYS, SESSION_TYPES, SLOTS } from '../utils/timetable.js'

// Fixtures for services/offeringService.js.

const { LECTURE, TUTORIAL, LAB } = SESSION_TYPES
const { PUBLISHED, UNPUBLISHED } = PUBLICATION_STATUS

export const MOCK_TERMS = [
  { id: 'term-w26', name: 'Winter 2026', active: true },
  { id: 'term-s27', name: 'Spring 2027', active: false },
]

const TUTORIAL_ROOMS = ['C7.201', 'C7.203', 'C7.205', 'C7.207', 'C6.204', 'C5.112', 'C3.110', 'C7.104']
const LAB_ROOMS = ['C7.02', 'C6.110', 'D4.101', 'C7.01']
const GROUP_NUMBERS = [7, 8, 9, 11, 12, 14, 15, 16, 17, 18]

let slotId = 0
const slot = (type, group, day, slotNumber, room, capacity, assigned) => ({ id: `slot-${++slotId}`, type, group, day, slot: slotNumber, room, capacity, assigned })

// Cells of the week (day and slot) that no semester-5 lecture uses.
const LECTURE_CELLS = new Set(['SAT-1', 'SUN-1', 'SUN-2', 'MON-2', 'WED-2', 'SAT-3'])
const FREE_CELLS = SLOTS.flatMap((time) => DAYS.map((day) => ({ day: day.key, slot: time.slot }))).filter((cell) => !LECTURE_CELLS.has(`${cell.day}-${cell.slot}`))

// `count` tutorial or lab groups spread over the week, sharing `assigned` students.
// Each `seed` gives a group number its own cell, so the sessions of one group
// (T7 and P7 of every course) never overlap.
function groups(type, count, capacity, assigned, seed) {
  const rooms = type === LAB ? LAB_ROOMS : TUTORIAL_ROOMS
  const prefix = type === LAB ? 'P' : 'T'
  let left = assigned
  return Array.from({ length: count }, (_, index) => {
    const taken = Math.min(capacity, Math.ceil(left / (count - index)))
    left -= taken
    const cell = FREE_CELLS[(seed * 3 + index * 5) % FREE_CELLS.length]
    return slot(type, `${prefix}${GROUP_NUMBERS[index]}`, cell.day, cell.slot, rooms[(seed + index) % rooms.length], capacity, taken)
  })
}

const offering = (id, code, name, creditHours, eligibleGroups, instructors, status, slots, publishBlockedReason = null) => ({
  id,
  termId: 'term-w26',
  course: { code, name, creditHours },
  eligibleGroups,
  instructors,
  status,
  publishBlockedReason,
  slots,
})

const CS5 = [{ major: 'CS', semester: 5 }]
const CS3 = [{ major: 'CS', semester: 3 }]
const BOTH5 = [
  { major: 'CS', semester: 5 },
  { major: 'DMET', semester: 5 },
]
const BOTH3 = [
  { major: 'CS', semester: 3 },
  { major: 'DMET', semester: 3 },
]

export const MOCK_OFFERINGS = [
  offering('off-csen301', 'CSEN 301', 'Data Structures and Algorithms', 4, CS3, ['Dr. Ahmed Fathy'], PUBLISHED, [
    slot(LECTURE, 'L1', 'SUN', 1, 'H10', 120, 113),
    slot(LECTURE, 'L2', 'MON', 1, 'H10', 120, 108),
    ...groups(TUTORIAL, 8, 30, 221, 0),
    ...groups(LAB, 8, 30, 221, 1),
  ]),
  offering('off-csen501', 'CSEN 501', 'Database I', 4, CS5, ['Dr. Nada Sherif', 'Eng. Omar Tarek', 'Eng. Farida Hesham'], PUBLISHED, [
    slot(LECTURE, 'L1', 'SAT', 1, 'H13', 180, 163),
    ...groups(TUTORIAL, 6, 30, 163, 2),
    ...groups(LAB, 6, 30, 163, 3),
  ]),
  offering('off-csen502', 'CSEN 502', 'Theory of Computation', 4, CS5, ['Dr. Tarek Mansour'], PUBLISHED, [slot(LECTURE, 'L1', 'SUN', 1, 'H12', 180, 158), ...groups(TUTORIAL, 6, 30, 158, 4)]),
  offering(
    'off-csen503',
    'CSEN 503',
    'Computer Networks',
    4,
    CS5,
    ['Dr. Amr Gamal'],
    UNPUBLISHED,
    [slot(LECTURE, 'L1', 'MON', 2, 'H13', 180, 0), ...groups(TUTORIAL, 6, 30, 0, 5), ...groups(LAB, 6, 30, 0, 0).map((group, index) => (index < 2 ? { ...group, room: null } : group))],
    '2 lab groups have no room',
  ),
  offering('off-dmet502', 'DMET 502', 'Computer Graphics', 4, BOTH5, ['Dr. Rania Aziz'], PUBLISHED, [
    slot(LECTURE, 'L1', 'SUN', 2, 'H14', 240, 214),
    ...groups(TUTORIAL, 8, 30, 214, 1),
    ...groups(LAB, 8, 30, 214, 6),
  ]),
  offering('off-math301', 'MATH 301', 'Mathematics III', 4, BOTH3, ['Dr. Heba Fouad'], PUBLISHED, [
    slot(LECTURE, 'L1', 'SAT', 3, 'H8', 150, 150),
    slot(LECTURE, 'L2', 'TUE', 1, 'H8', 150, 150),
    ...groups(TUTORIAL, 10, 30, 300, 3),
  ]),
  offering('off-math501', 'MATH 501', 'Numerical Analysis', 4, BOTH5, ['Dr. Heba Fouad'], PUBLISHED, [
    slot(LECTURE, 'L1', 'WED', 2, 'H2', 120, 0),
    slot(LECTURE, 'L2', 'SAT', 3, 'H2', 120, 0),
    ...groups(TUTORIAL, 8, 30, 0, 7),
  ]),
]

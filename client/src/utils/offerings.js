import { SESSION_TYPES } from './timetable.js'

// Figures derived from an offering's slots, shared by the offerings pages.

const TYPE_LETTERS = [
  [SESSION_TYPES.LECTURE, 'L'],
  [SESSION_TYPES.TUTORIAL, 'T'],
  [SESSION_TYPES.LAB, 'P'],
]

// "L 1 · T 6 · P 6": how many lecture, tutorial and lab groups an offering has.
export function groupCounts(offering) {
  return TYPE_LETTERS.map(([type, letter]) => [letter, offering.slots.filter((slot) => slot.type === type).length])
    .filter(([, count]) => count > 0)
    .map(([letter, count]) => `${letter} ${count}`)
    .join(' · ')
}

// Seats of an offering: every student takes one lecture, so the lecture groups
// give the capacity and the number assigned. { capacity, assigned, remaining }
export function seatTotals(offering) {
  const lectures = offering.slots.filter((slot) => slot.type === SESSION_TYPES.LECTURE)
  const capacity = lectures.reduce((total, slot) => total + slot.capacity, 0)
  const assigned = lectures.reduce((total, slot) => total + slot.assigned, 0)
  return { capacity, assigned, remaining: capacity - assigned }
}

// "CS, DMET": the majors an offering is open to.
export function eligibleMajors(offering) {
  return [...new Set(offering.eligibleGroups.map((group) => group.major))]
}

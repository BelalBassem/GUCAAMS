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
// give the capacity and the number assigned. A course with no lecture hours is
// counted by its tutorial groups, or else its lab groups.
// { capacity, assigned, remaining }
export function seatTotals(offering) {
  const type = TYPE_LETTERS.map(([key]) => key).find((key) => offering.slots.some((slot) => slot.type === key))
  const groups = offering.slots.filter((slot) => slot.type === type)
  const capacity = groups.reduce((total, slot) => total + slot.capacity, 0)
  const assigned = groups.reduce((total, slot) => total + slot.assigned, 0)
  return { capacity, assigned, remaining: capacity - assigned }
}

// "CSEN, DMET": the majors an offering is open to.
export function eligibleMajors(offering) {
  return [...new Set(offering.eligibleGroups.map((group) => group.major))]
}

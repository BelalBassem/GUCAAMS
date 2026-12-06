import { ROLES } from '../utils/roles.js'
import { ROOM_AVAILABILITY, ROOM_BOOKING_STATUS } from '../utils/statuses.js'
import { DAYS } from '../utils/timetable.js'
import apiClient from './apiClient.js'

// GUC Room Finder (Sprint 3). Contract status for every function in this file:
// agreed with Menna (server/controllers/roomFinderController.js and
// roomBookingController.js). Every function calls the server.
//
// Time comes from the server only: "today", "now", the slot, the teaching week
// and its parity are read from the responses, never from the browser clock.
//
// Errors are { error, code }; apiClient turns them into an ApiError whose
// message is the server's `error`, shown to the user as it is.
//
// Shapes the pages receive:
//   room:      { id, location ('C5.204'), type ('LECTURE' | 'TUTORIAL' | 'LAB'), building ('C5' | 'H'),
//                buildingLabel ('C5' | 'Lecture halls'), floor (number | null) }
//   at:        { mode ('NOW' | 'CHOSEN'), date ('YYYY-MM-DD'), day ('SAT'...'THU'), slot (1-5 | null),
//                startTime, endTime, inProgress, ended, teachingWeek, weekParity ('ODD' | 'EVEN' | null) }
//   rules:     { canBook, canBookHalls, multipleSlots, lastBookableDate, upcomingLimit }
//   occupant:  { kind: 'CLASS', courseCode ('CSEN 701'), courseName, componentType, groupNumber, tutorialNumber, elective }
//              { kind: 'BOOKING', bookingId, mine, bookedBy: { fullName, role (ROLES) } | null, purpose }
//   booking:   { id, room, date, day, slot, startTime, endTime, purpose, status ('ACTIVE' | 'CANCELLED'),
//                ended, createdAt, cancelledAt }

// The availability `status` filter: one of ROOM_AVAILABILITY, or every room.
export const ROOM_STATUS_FILTER = { ...ROOM_AVAILABILITY, ALL: 'ALL' }
export { ROOM_AVAILABILITY, ROOM_BOOKING_STATUS }
export const BOOKINGS_WHEN = { UPCOMING: 'UPCOMING', PAST: 'PAST', ALL: 'ALL' }
export const LECTURE_HALLS_BUILDING = 'H'

// What each kind of room is called on screen.
export const ROOM_TYPE_LABELS = { LECTURE: 'Lecture hall', TUTORIAL: 'Tutorial room', LAB: 'Lab' }

// 'CSEN 701' from 'CSEN701'.
export function formatCourseCode(code) {
  if (!code) return code ?? null
  const match = /^([A-Za-z]+)\s*(\d.*)$/.exec(String(code).trim())
  return match ? `${match[1].toUpperCase()} ${match[2]}` : code
}

// 'TUE' from 'tuesday'.
export function toDayKey(day) {
  if (!day) return null
  const name = String(day).toLowerCase()
  return DAYS.find((d) => d.label.toLowerCase() === name)?.key ?? String(day).toUpperCase()
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

// "Mon 7 Dec 2026" from a server date ('2026-12-07') and its day key ('MON'),
// read as written so the browser's time zone can never shift the day.
export function serverDateLabel(date, day) {
  const [year, month, dayOfMonth] = String(date ?? '').split('-').map(Number)
  if (!year || !month || !dayOfMonth) return date ?? 'Unavailable'
  const short = DAYS.find((d) => d.key === day)?.short
  return [short, dayOfMonth, MONTHS[month - 1], year].filter(Boolean).join(' ')
}

// ROLES.COORDINATOR from 'coordinator'.
function toRole(role) {
  if (!role) return null
  const key = String(role).toUpperCase()
  return ROLES[key] ?? key
}

export function buildingLabel(building) {
  return building === LECTURE_HALLS_BUILDING ? 'Lecture halls' : building
}

export function toRoom(room) {
  if (!room) return null
  return {
    id: String(room.id ?? room._id),
    location: room.location,
    type: room.type,
    building: room.building ?? null,
    buildingLabel: buildingLabel(room.building ?? null),
    floor: room.floor ?? null,
  }
}

function toAt(at) {
  if (!at) return null
  return {
    mode: at.mode,
    date: at.date,
    day: toDayKey(at.day),
    slot: at.slot ?? null,
    startTime: at.startTime ?? null,
    endTime: at.endTime ?? null,
    inProgress: Boolean(at.inProgress),
    ended: Boolean(at.ended),
    teachingWeek: at.teachingWeek ?? null,
    weekParity: at.weekParity ?? null,
  }
}

function toRules(rules) {
  return {
    canBook: Boolean(rules?.canBook),
    canBookHalls: Boolean(rules?.canBookHalls),
    multipleSlots: Boolean(rules?.multipleSlots),
    lastBookableDate: rules?.lastBookableDate ?? null,
    upcomingLimit: rules?.upcomingLimit ?? null,
  }
}

function toBookedBy(bookedBy) {
  return bookedBy ? { fullName: bookedBy.fullName, role: toRole(bookedBy.role) } : null
}

function toOccupant(occupant) {
  if (!occupant) return null
  if (occupant.kind === 'CLASS') {
    return {
      kind: 'CLASS',
      courseCode: formatCourseCode(occupant.courseCode),
      courseName: occupant.courseName ?? null,
      componentType: occupant.componentType ?? null,
      groupNumber: occupant.groupNumber ?? null,
      tutorialNumber: occupant.tutorialNumber ?? null,
      elective: Boolean(occupant.elective),
    }
  }
  return {
    kind: 'BOOKING',
    bookingId: occupant.bookingId ? String(occupant.bookingId) : null,
    mine: Boolean(occupant.mine),
    bookedBy: toBookedBy(occupant.bookedBy),
    purpose: occupant.purpose ?? null,
  }
}

function toBooking(booking) {
  return {
    id: String(booking.id ?? booking._id),
    room: toRoom(booking.room),
    date: booking.date,
    day: toDayKey(booking.day),
    slot: booking.slot,
    startTime: booking.startTime,
    endTime: booking.endTime,
    purpose: booking.purpose ?? null,
    status: booking.status,
    ended: Boolean(booking.ended),
    createdAt: booking.createdAt ?? null,
    cancelledAt: booking.cancelledAt ?? null,
  }
}

// Leaves out empty values: the server refuses unknown or blank fields.
function cleanParams(params) {
  return Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== ''))
}

// GET /rooms/availability?date&slot&type&building&floor&search&status
// date and slot together, or neither for now.
// Returns: { at, term, notice: { code, message } | null, rules,
//            rooms: [room + { status, freeUntil: { slot, time } | null, occupant, canBook }],
//            counts: { free, busy, total }, filterOptions: { types, buildings, floors } }
export async function getRoomAvailability({ date, slot, type, building, floor, search, status } = {}) {
  const params = cleanParams({ date: date && slot ? date : undefined, slot: date && slot ? slot : undefined, type, building, floor, search: search?.trim(), status })
  const { data } = await apiClient.get('/rooms/availability', { params })
  return {
    at: toAt(data.at),
    term: data.term ?? null,
    notice: data.notice ?? null,
    rules: toRules(data.bookingRules),
    rooms: (data.rooms ?? []).map((room) => ({
      ...toRoom(room),
      status: room.status,
      freeUntil: room.freeUntil ?? null,
      occupant: toOccupant(room.occupiedBy),
      canBook: Boolean(room.canBook),
    })),
    counts: data.counts ?? { free: 0, busy: 0, total: 0 },
    filterOptions: data.filterOptions ?? { types: [], buildings: [], floors: [] },
  }
}

// GET /rooms/:roomId/timetable
// Returns: { room, term, today, currentWeek: { teachingWeek, weekParity } | null, rules,
//            sessions: [{ day, slot, startTime, endTime, weekPattern, courseCode, courseName, componentType,
//                         groupNumber, tutorialNumber, elective, instructor }],
//            bookings: [{ date, day, slot, startTime, endTime, bookingId, mine, bookedBy, purpose }] }
export async function getRoomTimetable(roomId) {
  const { data } = await apiClient.get(`/rooms/${encodeURIComponent(roomId)}/timetable`)
  return {
    room: toRoom(data.room),
    term: data.term ?? null,
    today: data.today,
    currentWeek: data.currentWeek ?? null,
    rules: toRules(data.bookingRules),
    sessions: (data.sessions ?? []).map((session) => ({
      ...session,
      day: toDayKey(session.day),
      courseCode: formatCourseCode(session.courseCode),
      instructor: session.instructor ?? null,
    })),
    bookings: (data.bookings ?? []).map((booking) => ({
      ...booking,
      day: toDayKey(booking.day),
      bookingId: booking.bookingId ? String(booking.bookingId) : null,
      mine: Boolean(booking.mine),
      bookedBy: toBookedBy(booking.bookedBy),
      purpose: booking.purpose ?? null,
    })),
  }
}

// POST /room-bookings  { roomId, date, slots: [n], purpose? }
// Students and staff book exactly one slot; coordinators one or more slots of one date (all or none).
// Returns: [booking], one per slot.
export async function createRoomBooking({ roomId, date, slots, purpose }) {
  const body = { roomId, date, slots }
  if (purpose?.trim()) body.purpose = purpose.trim()
  const { data } = await apiClient.post('/room-bookings', body)
  return (data.bookings ?? []).map(toBooking)
}

// GET /room-bookings/me?when=UPCOMING | PAST | ALL
// UPCOMING: active and not ended, soonest first. PAST: ended or cancelled, newest first.
// Returns: [booking]
export async function getMyRoomBookings(when = BOOKINGS_WHEN.UPCOMING) {
  const { data } = await apiClient.get('/room-bookings/me', { params: { when } })
  return (data.bookings ?? []).map(toBooking)
}

// DELETE /room-bookings/:bookingId (one's own, until its slot ends)
// Returns: the booking, now CANCELLED.
export async function cancelRoomBooking(bookingId) {
  const { data } = await apiClient.delete(`/room-bookings/${encodeURIComponent(bookingId)}`)
  return toBooking(data.booking)
}

// Query keys, so every page invalidates the same lists after booking or cancelling.
export const roomFinderKeys = {
  all: ['room-finder'],
  availability: (filters) => ['room-finder', 'availability', filters],
  timetable: (roomId) => ['room-finder', 'timetable', roomId],
  myBookings: (when) => ['room-finder', 'my-bookings', when],
}

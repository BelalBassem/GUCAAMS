import Joi from 'joi';
import Room, { ROOM_TYPES } from '../models/roomModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import '../models/courseModel.js';
import LectureScheduleTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialScheduleTemplate from '../models/tutorialScheduleTemplateModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import RoomBooking from '../models/roomBookingModel.js';
import { STUDENT_ROLES } from '../models/userModel.js';
import { idOf } from '../config/generatedTimetable.js';
import { addDays, cairoDay } from '../config/calendarEvents.js';
import {
  WEEK_DAYS, cairoClock, classMeetings, classOccupancy, dayOfDate, freeUntil, isTeachingDay, parseRoomLocation,
  roomFinderClock, slotAt, slotEnded, slotTimes, teachingWeekFor,
} from '../config/roomFinder.js';

// GUC Room Finder (Sprint 3): free rooms now or at a chosen date and slot, and each room's weekly timetable.
// Errors of this feature carry a code for the frontend: { error, code }
export const roomFinderError = (status, code, message) => Object.assign(new Error(message), { status, code });

export async function respond(res, work, status = 200) {
  try {
    return res.status(status).json(await work());
  } catch (err) {
    if (err.status && err.code) return res.status(err.status).json({ error: err.message, code: err.code });
    throw err;
  }
}

function calendarDate(value, helpers) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  return valid ? value : helpers.error('any.invalid');
}
export const dateSchema = Joi.string().trim().custom(calendarDate).messages({ 'any.invalid': '{{#label}} must be a date as YYYY-MM-DD' });
export const slotSchema = Joi.number().integer().min(1).max(5);
const availabilitySchema = Joi.object({
  date: dateSchema,
  slot: slotSchema,
  type: Joi.string().valid(...ROOM_TYPES),
  building: Joi.string().trim().uppercase().max(20),
  floor: Joi.number().integer().min(0).max(20),
  search: Joi.string().trim().max(50).allow(''),
  status: Joi.string().valid('FREE', 'BUSY', 'ALL').default('FREE'),
}).and('date', 'slot').messages({ 'object.and': 'Choose both a date and a slot, or neither for now' });

export function validQuery(schema, query, code = 'INVALID_QUERY') {
  const { error, value } = schema.validate(query ?? {});
  if (error) throw roomFinderError(400, code, error.message);
  return value;
}

// Who may book what (Sprint 3 team decision): students and staff book tutorial rooms and labs, one slot at a time,
// up to 7 days ahead; students hold at most 2 upcoming bookings. Coordinators also book lecture halls, several slots
// at once, until the end of teaching. Administrators do not book.
export const BOOKING_DAYS_AHEAD = 7;
export const STUDENT_UPCOMING_LIMIT = 2;
export function bookingRules(role, term, clock) {
  const teachingEnd = cairoDay(term.teachingEnd);
  if (role === 'administrator') {
    return { canBook: false, canBookHalls: false, multipleSlots: false, lastBookableDate: null, upcomingLimit: null };
  }
  const coordinator = role === 'coordinator';
  const ahead = addDays(clock.date, BOOKING_DAYS_AHEAD);
  return {
    canBook: true, canBookHalls: coordinator, multipleSlots: coordinator,
    lastBookableDate: coordinator || teachingEnd < ahead ? teachingEnd : ahead,
    upcomingLimit: STUDENT_ROLES.includes(role) ? STUDENT_UPCOMING_LIMIT : null,
  };
}
export const bookingEnded = (booking, clock) => booking.date < clock.date || (booking.date === clock.date && slotEnded(booking.slot, clock.minutes));

// What others see of a booking: nothing about students' bookings; name, role and purpose of staff and coordinator
// bookings. The person who booked sees everything, including the id to cancel it.
export function publicBooking(booking, viewerId) {
  const mine = idOf(booking.user) === idOf(viewerId);
  const shown = mine || !STUDENT_ROLES.includes(booking.bookedBy.role);
  return {
    bookingId: mine ? idOf(booking) : null, mine,
    bookedBy: shown ? { fullName: booking.bookedBy.fullName, role: booking.bookedBy.role } : null,
    purpose: shown ? booking.purpose ?? null : null,
  };
}

export const toRoom = (room) => ({ id: idOf(room), location: room.roomLocation, type: room.roomType, ...parseRoomLocation(room.roomLocation) });
const byLocation = (a, b) => a.location.localeCompare(b.location, 'en', { numeric: true });
const toTerm = (term) => ({ id: idOf(term), name: term.name });
const classDetails = (meeting, courses) => ({
  courseCode: courses.get(meeting.courseOffering)?.code ?? null, courseName: courses.get(meeting.courseOffering)?.name ?? null,
  componentType: meeting.componentType, groupNumber: meeting.groupNumber, tutorialNumber: meeting.tutorialNumber, elective: meeting.elective,
});

// The active term, every published class that holds a room in it, and the current Cairo time.
export async function roomFinderContext() {
  const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).lean();
  if (!term) throw roomFinderError(409, 'NO_ACTIVE_TERM', 'There is no active term');
  const published = { academicTerm: term._id, publicationStatus: 'published' };
  const [lectures, tutorials, electives, offerings] = await Promise.all([
    LectureScheduleTemplate.find(published).lean(),
    TutorialScheduleTemplate.find(published).lean(),
    ElectiveSchedule.find(published).lean(),
    CourseOffering.find({ term: term._id }).populate('course', 'code name').lean(),
  ]);
  return {
    term,
    occupancy: classOccupancy(classMeetings([...lectures, ...tutorials], electives, offerings)),
    courses: new Map(offerings.map((offering) => [idOf(offering), offering.course])),
    clock: cairoClock(roomFinderClock.now()),
  };
}

// A chosen date and slot: a teaching day in the teaching period of the active term.
export function chosenSlot({ date, slot }, term, clock) {
  if (!isTeachingDay(date)) throw roomFinderError(400, 'NOT_A_TEACHING_DAY', 'There is no teaching on Fridays');
  const week = teachingWeekFor(date, term);
  if (!week) {
    throw roomFinderError(409, 'OUTSIDE_TEACHING_PERIOD',
      `Choose a date in the teaching period of ${term.name} (${cairoDay(term.teachingStart)} to ${cairoDay(term.teachingEnd)})`);
  }
  const live = date === clock.date ? slotAt(clock.minutes) : null;
  return {
    mode: 'CHOSEN', date, day: dayOfDate(date), slot, ...slotTimes(slot),
    inProgress: Boolean(live?.inProgress && live.slot === slot),
    ended: date < clock.date || (date === clock.date && slotEnded(slot, clock.minutes)),
    ...week,
  };
}

// "Now": the slot in progress, or the next one today. Otherwise a notice and no slot.
function currentSlot(term, clock) {
  const at = { mode: 'NOW', date: clock.date, day: clock.day, slot: null, startTime: null, endTime: null,
    inProgress: false, ended: false, teachingWeek: null, weekParity: null };
  if (!isTeachingDay(clock.date)) {
    return { at, notice: { code: 'NOT_A_TEACHING_DAY', message: 'There is no teaching on Fridays. Choose a date and slot.' } };
  }
  const week = teachingWeekFor(clock.date, term);
  if (!week) {
    return { at, notice: { code: 'OUTSIDE_TEACHING_PERIOD', message: `Today is outside the teaching period of ${term.name}.` } };
  }
  const slot = slotAt(clock.minutes);
  if (!slot) {
    return { at: { ...at, ...week }, notice: { code: 'NO_TEACHING_NOW', message: 'There are no more teaching slots today. Choose a date and slot.' } };
  }
  const { inProgress, ...times } = slot;
  return { at: { ...at, ...times, inProgress, ...week }, notice: null };
}

// Free rooms first, the longest free first, then by location.
function availabilityOrder(a, b) {
  if (a.status !== b.status) return a.status === 'FREE' ? -1 : 1;
  const until = (row) => row.status === 'FREE' ? row.freeUntil?.slot ?? 6 : 0;
  return until(b) - until(a) || byLocation(a, b);
}

// GET /api/rooms/availability?date&slot&type&building&floor&search&status
export async function roomAvailability(req, res) {
  return respond(res, async () => {
    const filters = validQuery(availabilitySchema, req.query);
    const context = await roomFinderContext();
    const { at, notice } = filters.date
      ? { at: chosenSlot(filters, context.term, context.clock), notice: null }
      : currentSlot(context.term, context.clock);
    const rooms = (await Room.find().lean()).map(toRoom).sort(byLocation);
    const search = filters.search?.toLowerCase();
    const matching = rooms.filter((room) => (!filters.type || room.type === filters.type)
      && (!filters.building || room.building === filters.building)
      && (filters.floor === undefined || room.floor === filters.floor)
      && (!search || room.location.toLowerCase().includes(search)));
    const filterOptions = {
      types: [...ROOM_TYPES],
      buildings: [...new Set(rooms.map((room) => room.building).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
      floors: [...new Set(rooms.map((room) => room.floor).filter((floor) => floor !== null))].sort((a, b) => a - b),
    };
    const rules = bookingRules(req.user.role, context.term, context.clock);
    const base = { at, term: toTerm(context.term), notice, bookingRules: rules };
    if (notice) return { ...base, rooms: [], counts: { free: 0, busy: 0, total: matching.length }, filterOptions };

    const bookings = new Map((await RoomBooking.find({ date: at.date, status: 'ACTIVE' }).lean())
      .map((booking) => [`${idOf(booking.room)}:${booking.slot}`, booking]));
    const classAt = (room, slot) => context.occupancy.classAt(room.id, at.day, slot, at.weekParity);
    const bookingAt = (room, slot) => bookings.get(`${room.id}:${slot}`) ?? null;
    const bookableDate = rules.canBook && !at.ended && at.date <= rules.lastBookableDate;
    const rows = matching.map((room) => {
      const lesson = classAt(room, at.slot);
      const booking = lesson ? null : bookingAt(room, at.slot);
      const free = !lesson && !booking;
      return {
        ...room, status: free ? 'FREE' : 'BUSY',
        freeUntil: free ? freeUntil((slot) => Boolean(classAt(room, slot) || bookingAt(room, slot)), at.slot) : null,
        occupiedBy: lesson ? { kind: 'CLASS', ...classDetails(lesson, context.courses) }
          : booking ? { kind: 'BOOKING', ...publicBooking(booking, req.user._id) } : null,
        // The room's type, the date and the slot allow this person to book it; per-person limits are checked on booking
        canBook: free && bookableDate && (room.type !== 'LECTURE' || rules.canBookHalls),
      };
    }).sort(availabilityOrder);
    const free = rows.filter((row) => row.status === 'FREE').length;
    return {
      ...base,
      rooms: filters.status === 'ALL' ? rows : rows.filter((row) => row.status === filters.status),
      counts: { free, busy: rows.length - free, total: rows.length },
      filterOptions,
    };
  });
}

// GET /api/rooms/:roomId/timetable - the room's classes in a teaching week (odd and even weeks).
export async function roomTimetable(req, res) {
  return respond(res, async () => {
    if (!/^[a-f\d]{24}$/i.test(req.params.roomId)) throw roomFinderError(400, 'INVALID_ID', 'Invalid room id');
    validQuery(Joi.object({}), req.query);
    const room = await Room.findById(req.params.roomId).lean();
    if (!room) throw roomFinderError(404, 'ROOM_NOT_FOUND', 'Room not found');
    const context = await roomFinderContext();
    const sessions = context.occupancy.forRoom(room._id).map((meeting) => ({
      day: meeting.day, slot: meeting.slot, ...slotTimes(meeting.slot), weekPattern: meeting.weekPattern,
      ...classDetails(meeting, context.courses), instructor: meeting.instructor,
    })).sort((a, b) => WEEK_DAYS.indexOf(a.day) - WEEK_DAYS.indexOf(b.day) || a.slot - b.slot
      || a.weekPattern.localeCompare(b.weekPattern));
    const bookings = (await RoomBooking.find({ room: room._id, status: 'ACTIVE', date: { $gte: context.clock.date } }).lean())
      .filter((booking) => !bookingEnded(booking, context.clock))
      .sort((a, b) => a.date.localeCompare(b.date) || a.slot - b.slot)
      .map((booking) => ({ date: booking.date, day: dayOfDate(booking.date), ...slotTimes(booking.slot),
        ...publicBooking(booking, req.user._id) }));
    return {
      room: toRoom(room),
      term: toTerm(context.term),
      today: context.clock.date,
      currentWeek: teachingWeekFor(context.clock.date, context.term),
      bookingRules: bookingRules(req.user.role, context.term, context.clock),
      sessions,
      bookings,
    };
  });
}

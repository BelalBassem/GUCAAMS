import { TEACHING_SLOTS } from './teachingTimetable.js';
import { flattenTemplate, idOf } from './generatedTimetable.js';
import { flattenElectiveSchedule } from './electiveTimetable.js';
import { UNIVERSITY_TIME_ZONE, addDays, cairoDay, saturdayOffset } from './calendarEvents.js';

// GUC Room Finder (Sprint 3): which rooms are free in a slot, from the published timetable of the active term.
export const WEEK_DAYS = Object.freeze(['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday']);
export const WEEK_PARITIES = Object.freeze(['ODD', 'EVEN']);

// The one place the Room Finder reads the current time. It is the server machine's clock.
// An object, so tests can mock roomFinderClock.now.
export const roomFinderClock = { now: () => new Date() };

const toMinutes = (time) => { const [hours, minutes] = time.split(':').map(Number); return hours * 60 + minutes; };
export const slotTimes = (slot) => TEACHING_SLOTS.find((entry) => entry.slot === slot) ?? null;

// 'YYYY-MM-DD' -> 'saturday' ... 'friday'
export const dayOfDate = (day) => WEEK_DAYS[saturdayOffset(day)];
export const isTeachingDay = (day) => dayOfDate(day) !== 'friday';

// Cairo wall-clock date, weekday and minutes since midnight for an instant.
export function cairoClock(instant) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: UNIVERSITY_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant).map((part) => [part.type, part.value]));
  const date = cairoDay(instant);
  return { date, day: dayOfDate(date), minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

// The slot in progress at this minute, otherwise the next slot today; null after the last slot.
export function slotAt(minutes) {
  const current = TEACHING_SLOTS.find((entry) => toMinutes(entry.startTime) <= minutes && minutes < toMinutes(entry.endTime));
  if (current) return { ...current, inProgress: true };
  const next = TEACHING_SLOTS.find((entry) => toMinutes(entry.startTime) > minutes);
  return next ? { ...next, inProgress: false } : null;
}

// A slot can still be booked until its end time.
export const slotEnded = (slot, minutes) => minutes >= toMinutes(slotTimes(slot).endTime);

// Teaching week of a date, numbered like #116 calendar sync: week 1 is the Saturday-to-Thursday week that contains
// teachingStart, then odd and even weeks alternate. null outside the teaching period.
export function teachingWeekFor(day, term) {
  const start = cairoDay(term.teachingStart);
  if (day < start || day > cairoDay(term.teachingEnd)) return null;
  const firstSaturday = addDays(start, -saturdayOffset(start));
  const teachingWeek = Math.floor((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${firstSaturday}T00:00:00Z`)) / (7 * 86400000)) + 1;
  return { teachingWeek, weekParity: teachingWeek % 2 ? 'ODD' : 'EVEN' };
}

export const meetsInWeek = (weekPattern, weekParity) => weekPattern === 'EVERY_WEEK'
  || (weekPattern === 'ODD_WEEKS' && weekParity === 'ODD') || (weekPattern === 'EVEN_WEEKS' && weekParity === 'EVEN');

// 'C5.204' -> { building: 'C5', floor: 2 }; lecture halls 'H12' -> { building: 'H', floor: null }
export function parseRoomLocation(location) {
  const text = String(location ?? '').trim();
  const room = /^([A-Za-z]+\d*)\.(\d)/.exec(text);
  if (room) return { building: room[1].toUpperCase(), floor: Number(room[2]) };
  const hall = /^([A-Za-z]+)\d+$/.exec(text);
  return hall ? { building: hall[1].toUpperCase(), floor: null } : { building: null, floor: null };
}

// Every class meeting that holds a room: published lecture/tutorial templates and published elective schedules
// (every parallel elective option keeps its room, whether or not students declared it).
export function classMeetings(templates, electiveSchedules = [], offerings = []) {
  const published = (row) => row.publicationStatus === 'published';
  const core = templates.filter(published).flatMap(flattenTemplate).map((meeting) => ({ ...meeting, elective: false }));
  const electives = electiveSchedules.filter(published).flatMap((schedule) => flattenElectiveSchedule(schedule, offerings))
    .map((meeting) => ({ ...meeting, elective: true }));
  return [...core, ...electives].map((meeting) => ({
    room: idOf(meeting.room), day: meeting.day, slot: meeting.slot, weekPattern: meeting.weekPattern,
    courseOffering: idOf(meeting.courseOffering), componentType: meeting.componentType,
    groupNumber: meeting.groupNumber ?? null,
    tutorialNumber: meeting.componentType === 'LECTURE' ? null : meeting.tutorialNumber ?? null,
    instructor: meeting.instructor?.name ?? null, elective: meeting.elective,
  }));
}

// Lookup of class meetings by room, day and slot.
export function classOccupancy(meetings) {
  const cells = new Map();
  for (const meeting of meetings) {
    const key = `${meeting.room}:${meeting.day}:${meeting.slot}`;
    cells.set(key, [...(cells.get(key) ?? []), meeting]);
  }
  return {
    // The class in this room at this day and slot in a week of this parity, or null.
    classAt: (roomId, day, slot, weekParity) => (cells.get(`${idOf(roomId)}:${day}:${slot}`) ?? [])
      .find((meeting) => meetsInWeek(meeting.weekPattern, weekParity)) ?? null,
    forRoom: (roomId) => meetings.filter((meeting) => meeting.room === idOf(roomId)),
  };
}

// The first busy slot after fromSlot on the same day ({ slot, time: its start }), or null when free for the rest of the day.
export function freeUntil(isBusy, fromSlot) {
  for (let slot = fromSlot + 1; slot <= TEACHING_SLOTS.length; slot += 1) {
    if (isBusy(slot)) return { slot, time: slotTimes(slot).startTime };
  }
  return null;
}

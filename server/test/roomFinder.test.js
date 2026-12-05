import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyDays } from '../config/generatedTimetable.js';
import { firstMeetingDay } from '../config/calendarEvents.js';
import {
  cairoClock, classMeetings, classOccupancy, dayOfDate, freeUntil, isTeachingDay, meetsInWeek, parseRoomLocation,
  slotAt, slotEnded, teachingWeekFor,
} from '../config/roomFinder.js';

// Run with: node --import ./test/noDatabase.js --test test/roomFinder.test.js
const id = (n) => String(n).padStart(24, 'r');
// Winter 2026 as stored: teaching Monday 12 Oct to Friday 11 Dec (midnight UTC)
const TERM = { teachingStart: new Date('2026-10-12T00:00:00Z'), teachingEnd: new Date('2026-12-11T00:00:00Z') };
const ROOM_A = id(1); const ROOM_B = id(2); const HALL = id(3);
const OFFERING = id(10); const ELECTIVE_A = id(11); const ELECTIVE_B = id(12);
const teacher = { name: 'Dr. Amr', instructorType: 'Lecturer' };
const meeting = (room, componentType = 'LECTURE') => ({ courseOffering: OFFERING, componentType, instructor: teacher, room });
function template({ cells = [], tutorialNumber, publicationStatus = 'published' }) {
  const days = emptyDays();
  for (const [day, slot, field, value] of cells) days[day][slot - 1][field] = value;
  return { _id: id(20 + cells.length), academicTerm: id(9), major: id(8), semesterNumber: 7, groupNumber: 3,
    ...(tutorialNumber ? { tutorialNumber } : {}), publicationStatus, ...days };
}
const electiveSchedule = (publicationStatus = 'published') => ({
  _id: id(30), academicTerm: id(9), major: id(8), semesterNumber: 9, groupNumber: 1, tutorialNumber: 2, publicationStatus,
  blocks: [{ blockNumber: 1, lecture: { day: 'wednesday', slot: 1 }, tutorial: { day: 'thursday', slot: 4 }, options: [
    { courseOffering: ELECTIVE_A, lecture: { room: HALL, instructorId: id(40) }, tutorial: { room: ROOM_A, instructorId: id(41) } },
    { courseOffering: ELECTIVE_B, lecture: { room: id(4), instructorId: id(42) }, tutorial: { room: ROOM_B, instructorId: id(43) } },
  ] }],
});

test('dates map to teaching days, with Friday as the only non-teaching day', () => {
  assert.equal(dayOfDate('2026-12-05'), 'saturday');
  assert.equal(dayOfDate('2026-12-06'), 'sunday');
  assert.equal(dayOfDate('2026-12-10'), 'thursday');
  assert.equal(dayOfDate('2026-12-11'), 'friday');
  assert.equal(isTeachingDay('2026-12-10'), true);
  assert.equal(isTeachingDay('2026-12-11'), false);
});

test('the clock is read in Cairo time, whatever the server time zone', () => {
  // Cairo is UTC+2 in December
  assert.deepEqual(cairoClock(new Date('2026-12-06T09:50:00Z')), { date: '2026-12-06', day: 'sunday', minutes: 11 * 60 + 50 });
  // 00:30 Sunday in Cairo is still Saturday in UTC
  assert.deepEqual(cairoClock(new Date('2026-12-05T22:30:00Z')), { date: '2026-12-06', day: 'sunday', minutes: 30 });
});

test('the current slot, or the next one today, from the time of day', () => {
  const at = (time) => { const [h, m] = time.split(':').map(Number); return slotAt(h * 60 + m); };
  assert.deepEqual(at('07:30'), { slot: 1, startTime: '08:15', endTime: '09:45', inProgress: false });
  assert.deepEqual(at('08:15'), { slot: 1, startTime: '08:15', endTime: '09:45', inProgress: true });
  assert.equal(at('09:45').slot, 2); assert.equal(at('09:45').inProgress, false); // break between slots
  assert.deepEqual(at('12:30'), { slot: 3, startTime: '11:45', endTime: '13:15', inProgress: true });
  assert.equal(at('13:20').slot, 4); assert.equal(at('13:20').inProgress, false); // lunch break
  assert.equal(at('17:14').slot, 5); assert.equal(at('17:14').inProgress, true);
  assert.equal(at('17:15'), null);
  assert.equal(at('22:00'), null);
});

test('a slot can be booked until its end time, not only before its start', () => {
  assert.equal(slotEnded(3, 12 * 60 + 30), false); // 12:30, slot 3 runs 11:45-13:15
  assert.equal(slotEnded(3, 13 * 60 + 14), false);
  assert.equal(slotEnded(3, 13 * 60 + 15), true);
});

test('teaching weeks count from the Saturday week containing teachingStart', () => {
  assert.deepEqual(teachingWeekFor('2026-10-12', TERM), { teachingWeek: 1, weekParity: 'ODD' });
  assert.deepEqual(teachingWeekFor('2026-10-15', TERM), { teachingWeek: 1, weekParity: 'ODD' });
  assert.deepEqual(teachingWeekFor('2026-10-17', TERM), { teachingWeek: 2, weekParity: 'EVEN' });
  assert.deepEqual(teachingWeekFor('2026-12-05', TERM), { teachingWeek: 9, weekParity: 'ODD' });
  assert.deepEqual(teachingWeekFor('2026-12-10', TERM), { teachingWeek: 9, weekParity: 'ODD' });
  assert.deepEqual(teachingWeekFor('2026-12-11', TERM), { teachingWeek: 9, weekParity: 'ODD' });
  assert.equal(teachingWeekFor('2026-10-10', TERM), null); // Saturday of week 1, before teaching starts
  assert.equal(teachingWeekFor('2026-12-12', TERM), null);
});

test('week parity agrees with the dates calendar sync gives odd and even meetings', () => {
  for (const day of ['saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday']) {
    assert.equal(teachingWeekFor(firstMeetingDay({ day, weekPattern: 'ODD_WEEKS' }, '2026-10-12'), TERM).weekParity, 'ODD');
    assert.equal(teachingWeekFor(firstMeetingDay({ day, weekPattern: 'EVEN_WEEKS' }, '2026-10-12'), TERM).weekParity, 'EVEN');
  }
  assert.equal(meetsInWeek('EVERY_WEEK', 'EVEN'), true);
  assert.equal(meetsInWeek('ODD_WEEKS', 'EVEN'), false);
  assert.equal(meetsInWeek('EVEN_WEEKS', 'EVEN'), true);
});

test('building and floor are read from the room location', () => {
  assert.deepEqual(parseRoomLocation('C5.204'), { building: 'C5', floor: 2 });
  assert.deepEqual(parseRoomLocation('C7.320'), { building: 'C7', floor: 3 });
  assert.deepEqual(parseRoomLocation('H12'), { building: 'H', floor: null });
  assert.deepEqual(parseRoomLocation('Library'), { building: null, floor: null });
});

test('published lecture, tutorial and elective meetings hold their rooms; drafts do not', () => {
  const meetings = classMeetings([
    template({ cells: [['sunday', 3, 'everyWeek', meeting(HALL)]] }),
    template({ tutorialNumber: 2, cells: [['monday', 2, 'oddWeeks', meeting(ROOM_A, 'TUTORIAL')],
      ['monday', 2, 'evenWeeks', meeting(ROOM_B, 'LAB')]] }),
    template({ publicationStatus: 'draft', cells: [['sunday', 1, 'everyWeek', meeting(ROOM_A)]] }),
  ], [electiveSchedule(), electiveSchedule('draft')], [
    { _id: ELECTIVE_A, instructors: [{ userId: id(40), name: 'Dr. Mona', instructorType: 'Lecturer' }] },
  ]);

  assert.equal(meetings.length, 7); // 1 lecture + 2 tutorial/lab + 2 options x (lecture + tutorial)
  assert.deepEqual(meetings[0], { room: HALL, day: 'sunday', slot: 3, weekPattern: 'EVERY_WEEK', courseOffering: OFFERING,
    componentType: 'LECTURE', groupNumber: 3, tutorialNumber: null, instructor: 'Dr. Amr', elective: false });
  assert.equal(meetings[1].tutorialNumber, 2);
  assert.deepEqual(meetings.filter((row) => row.elective).map((row) => [row.room, row.day, row.slot, row.weekPattern]), [
    [HALL, 'wednesday', 1, 'EVERY_WEEK'], [ROOM_A, 'thursday', 4, 'EVERY_WEEK'],
    [id(4), 'wednesday', 1, 'EVERY_WEEK'], [ROOM_B, 'thursday', 4, 'EVERY_WEEK'],
  ]);
  assert.equal(meetings.find((row) => row.elective).instructor, 'Dr. Mona');

  const occupancy = classOccupancy(meetings);
  assert.equal(occupancy.classAt(HALL, 'sunday', 3, 'ODD').componentType, 'LECTURE');
  assert.equal(occupancy.classAt(HALL, 'sunday', 3, 'EVEN').componentType, 'LECTURE');
  assert.equal(occupancy.classAt(ROOM_A, 'monday', 2, 'ODD').componentType, 'TUTORIAL');
  assert.equal(occupancy.classAt(ROOM_A, 'monday', 2, 'EVEN'), null); // odd-week tutorial only
  assert.equal(occupancy.classAt(ROOM_B, 'monday', 2, 'ODD'), null);
  assert.equal(occupancy.classAt(ROOM_B, 'monday', 2, 'EVEN').componentType, 'LAB');
  assert.equal(occupancy.classAt(ROOM_A, 'sunday', 1, 'ODD'), null); // draft template ignored
  assert.equal(occupancy.forRoom(ROOM_A).length, 2);
});

test('free until is the start of the next busy slot that day', () => {
  assert.deepEqual(freeUntil((slot) => slot === 4, 2), { slot: 4, time: '13:45' });
  assert.deepEqual(freeUntil((slot) => slot === 2 || slot === 5, 3), { slot: 5, time: '15:45' });
  assert.equal(freeUntil(() => false, 1), null);
  assert.equal(freeUntil(() => true, 5), null);
});

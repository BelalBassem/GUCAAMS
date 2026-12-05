import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import roomRoutes from '../routes/roomRoutes.js';
import User from '../models/userModel.js';
import Room from '../models/roomModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import LectureScheduleTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialScheduleTemplate from '../models/tutorialScheduleTemplateModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import { emptyDays } from '../config/generatedTimetable.js';
import { roomFinderClock } from '../config/roomFinder.js';

// Run with: node --import ./test/noDatabase.js --test test/roomAvailability.test.js
const SECRET = 'room-finder-isolated-test-secret';
const id = (n) => String(n).padStart(24, 'a');
const USERS = { student: id(1), admin: id(2) };
const TERM = { _id: id(9), name: 'Winter 2026', isActive: true,
  teachingStart: new Date('2026-10-12T00:00:00Z'), teachingEnd: new Date('2026-12-11T00:00:00Z') };
const ROOMS = [
  { _id: id(21), roomType: 'LECTURE', roomLocation: 'H12' },
  { _id: id(22), roomType: 'LECTURE', roomLocation: 'H5' },
  { _id: id(23), roomType: 'TUTORIAL', roomLocation: 'C5.204' },
  { _id: id(24), roomType: 'TUTORIAL', roomLocation: 'C5.205' },
  { _id: id(25), roomType: 'LAB', roomLocation: 'C7.220' },
  { _id: id(26), roomType: 'TUTORIAL', roomLocation: 'C4.101' },
];
const room = (location) => ROOMS.find((row) => row.roomLocation === location)._id;
const CORE = id(31); const ELECTIVE = id(32);
const OFFERINGS = [
  { _id: CORE, course: { code: 'CSEN701', name: 'Embedded Systems' }, instructors: [] },
  { _id: ELECTIVE, course: { code: 'CSEN911', name: 'Robotics' },
    instructors: [{ userId: id(41), name: 'Dr. Mona', instructorType: 'Lecturer' }, { userId: id(42), name: 'Eng. Ali', instructorType: 'TA Tutorial' }] },
];
const meeting = (location, componentType) => ({ courseOffering: CORE, componentType,
  instructor: { name: componentType === 'LECTURE' ? 'Dr. Amr' : 'Eng. Sara', instructorType: 'Lecturer' }, room: room(location) });
function template(cells, tutorialNumber) {
  const days = emptyDays();
  for (const [day, slot, field, value] of cells) days[day][slot - 1][field] = value;
  return { _id: id(50 + (tutorialNumber ?? 0)), academicTerm: TERM._id, major: id(8), semesterNumber: 7, groupNumber: 3,
    ...(tutorialNumber ? { tutorialNumber } : {}), publicationStatus: 'published', ...days };
}
// Sunday: H12 lecture slot 3 every week, H5 lecture slot 5 every week; C5.204 tutorial slot 3 odd weeks,
// C5.205 tutorial slot 4 every week, C7.220 lab slot 3 even weeks. Elective: H5 Wednesday 1, C4.101 Thursday 4.
const LECTURES = [template([['sunday', 3, 'everyWeek', meeting('H12', 'LECTURE')], ['sunday', 5, 'everyWeek', meeting('H5', 'LECTURE')]])];
const TUTORIALS = [template([['sunday', 3, 'oddWeeks', meeting('C5.204', 'TUTORIAL')], ['sunday', 3, 'evenWeeks', meeting('C7.220', 'LAB')],
  ['sunday', 4, 'everyWeek', meeting('C5.205', 'TUTORIAL')]], 2)];
const ELECTIVES = [{ _id: id(60), academicTerm: TERM._id, major: id(8), semesterNumber: 9, groupNumber: 1, tutorialNumber: 2,
  publicationStatus: 'published', blocks: [{ blockNumber: 1, lecture: { day: 'wednesday', slot: 1 }, tutorial: { day: 'thursday', slot: 4 },
    options: [{ courseOffering: ELECTIVE, lecture: { room: room('H5'), instructorId: id(41) }, tutorial: { room: room('C4.101'), instructorId: id(42) } }] }] }];

// A chainable, awaitable stand-in for a Mongoose query
function query(result) {
  const chain = { select: () => chain, lean: () => chain, populate: () => chain, sort: () => chain,
    then: (resolve, reject) => Promise.resolve(typeof result === 'function' ? result() : result).then(resolve, reject) };
  return chain;
}

function setup(t, { now = '2026-12-06T09:50:00Z', term = TERM } = {}) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  const forbidden = () => { throw new Error('Database access is forbidden in room finder tests'); };
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);

  const users = { [USERS.student]: { _id: USERS.student, role: 'normal_student' }, [USERS.admin]: { _id: USERS.admin, role: 'administrator' } };
  for (const user of Object.values(users)) Object.assign(user, { isActive: true, tokenVersion: 0 });
  t.mock.method(User, 'findById', (userId) => query(users[String(userId)] ?? null));
  const filters = [];
  t.mock.method(roomFinderClock, 'now', () => new Date(now));
  t.mock.method(AcademicTerm, 'findOne', (filter) => { filters.push(['term', filter]); return query(term); });
  t.mock.method(LectureScheduleTemplate, 'find', (filter) => { filters.push(['lectures', filter]); return query(LECTURES); });
  t.mock.method(TutorialScheduleTemplate, 'find', (filter) => { filters.push(['tutorials', filter]); return query(TUTORIALS); });
  t.mock.method(ElectiveSchedule, 'find', (filter) => { filters.push(['electives', filter]); return query(ELECTIVES); });
  t.mock.method(CourseOffering, 'find', () => query(OFFERINGS));
  t.mock.method(Room, 'find', () => query(ROOMS));
  t.mock.method(Room, 'findById', (roomId) => query(ROOMS.find((row) => row._id === String(roomId)) ?? null));

  const app = express();
  app.use('/api/rooms', roomRoutes);
  const server = app.listen(0);
  t.after(() => server.close());
  const get = async (path, userId = USERS.student) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/rooms${path}`,
      { headers: userId ? { authorization: `Bearer ${jwt.sign({ sub: userId, ver: 0 }, SECRET)}` } : {} });
    return { status: response.status, body: await response.json() };
  };
  return { get, filters };
}
const summary = (rooms) => rooms.map((row) => [row.location, row.status, row.freeUntil?.time ?? null]);

test('now: free rooms in the current slot, the longest free first, with free-until times', async (t) => {
  const { get, filters } = setup(t); // Sunday 6 Dec 11:50 in Cairo: slot 3, teaching week 9 (odd)
  const { status, body } = await get('/availability');
  assert.equal(status, 200);
  assert.deepEqual(body.at, { mode: 'NOW', date: '2026-12-06', day: 'sunday', slot: 3, startTime: '11:45', endTime: '13:15',
    inProgress: true, ended: false, teachingWeek: 9, weekParity: 'ODD' });
  assert.deepEqual(body.term, { id: TERM._id, name: 'Winter 2026' });
  assert.equal(body.notice, null);
  // C7.220's lab is in even weeks only; H5 is taken at 15:45, C5.205 at 13:45
  assert.deepEqual(summary(body.rooms), [['C4.101', 'FREE', null], ['C7.220', 'FREE', null], ['H5', 'FREE', '15:45'], ['C5.205', 'FREE', '13:45']]);
  assert.deepEqual(body.rooms[0], { id: room('C4.101'), location: 'C4.101', type: 'TUTORIAL', building: 'C4', floor: 1,
    status: 'FREE', freeUntil: null, occupiedBy: null });
  assert.deepEqual(body.rooms[3].freeUntil, { slot: 4, time: '13:45' });
  assert.deepEqual(body.counts, { free: 4, busy: 2, total: 6 });
  assert.deepEqual(body.filterOptions, { types: ['LECTURE', 'TUTORIAL', 'LAB'], buildings: ['C4', 'C5', 'C7', 'H'], floors: [1, 2] });
  // Only published timetables of the active term are read
  assert.deepEqual(filters.find(([name]) => name === 'term')[1], { isActive: true, isArchived: { $ne: true } });
  for (const name of ['lectures', 'tutorials', 'electives']) {
    assert.deepEqual(filters.find(([entry]) => entry === name)[1], { academicTerm: TERM._id, publicationStatus: 'published' });
  }
});

test('busy rooms say which class holds them', async (t) => {
  const { get } = setup(t);
  const { body } = await get('/availability?status=BUSY');
  assert.deepEqual(summary(body.rooms), [['C5.204', 'BUSY', null], ['H12', 'BUSY', null]]);
  assert.deepEqual(body.rooms[0].occupiedBy, { kind: 'CLASS', courseCode: 'CSEN701', courseName: 'Embedded Systems',
    componentType: 'TUTORIAL', groupNumber: 3, tutorialNumber: 2, elective: false });
  assert.deepEqual(body.rooms[1].occupiedBy, { kind: 'CLASS', courseCode: 'CSEN701', courseName: 'Embedded Systems',
    componentType: 'LECTURE', groupNumber: 3, tutorialNumber: null, elective: false });
  assert.equal((await get('/availability?status=ALL')).body.rooms.length, 6);
});

test('a chosen date uses that week\'s parity: odd-week classes free the room in even weeks', async (t) => {
  const { get } = setup(t);
  const { status, body } = await get('/availability?date=2026-11-29&slot=3&status=ALL'); // Sunday, week 8 (even)
  assert.equal(status, 200);
  assert.deepEqual(body.at, { mode: 'CHOSEN', date: '2026-11-29', day: 'sunday', slot: 3, startTime: '11:45', endTime: '13:15',
    inProgress: false, ended: true, teachingWeek: 8, weekParity: 'EVEN' });
  const statusOf = Object.fromEntries(body.rooms.map((row) => [row.location, row.status]));
  assert.equal(statusOf['C5.204'], 'FREE');
  assert.equal(statusOf['C7.220'], 'BUSY');
  assert.equal(body.rooms.find((row) => row.location === 'C7.220').occupiedBy.componentType, 'LAB');
});

test('a chosen slot today says whether it is running or over; later slots are not', async (t) => {
  const { get } = setup(t, { now: '2026-12-06T10:30:00Z' }); // 12:30 in Cairo
  const running = (await get('/availability?date=2026-12-06&slot=3')).body.at;
  assert.equal(running.inProgress, true); assert.equal(running.ended, false);
  const over = (await get('/availability?date=2026-12-06&slot=2')).body.at;
  assert.equal(over.inProgress, false); assert.equal(over.ended, true);
  const later = (await get('/availability?date=2026-12-08&slot=1')).body.at;
  assert.equal(later.inProgress, false); assert.equal(later.ended, false); assert.equal(later.day, 'tuesday');
});

test('filters: type, building (any case), floor and location search', async (t) => {
  const { get } = setup(t);
  const locations = async (path) => (await get(`/availability?status=ALL&${path}`)).body.rooms.map((row) => row.location).sort();
  assert.deepEqual(await locations('type=LECTURE'), ['H12', 'H5']);
  assert.deepEqual(await locations('building=c5'), ['C5.204', 'C5.205']);
  assert.deepEqual(await locations('floor=1'), ['C4.101']);
  assert.deepEqual(await locations('search=20'), ['C5.204', 'C5.205', 'C7.220']);
  assert.deepEqual(await locations('type=TUTORIAL&building=C5&search=205'), ['C5.205']);
  assert.deepEqual((await get('/availability?type=TUTORIAL&building=C5')).body.counts, { free: 1, busy: 1, total: 2 });
});

test('now, outside teaching slots: a notice and no rooms', async (t) => {
  const cases = [
    ['2026-12-06T15:30:00Z', 'NO_TEACHING_NOW', 9], // Sunday 17:30
    ['2026-12-11T08:00:00Z', 'NOT_A_TEACHING_DAY', null], // Friday
    ['2026-12-12T08:00:00Z', 'OUTSIDE_TEACHING_PERIOD', null], // Saturday after teaching ended
  ];
  for (const [now, code, week] of cases) {
    const { get } = setup(t, { now });
    const { status, body } = await get('/availability');
    assert.equal(status, 200);
    assert.equal(body.notice.code, code);
    assert.equal(typeof body.notice.message, 'string');
    assert.equal(body.at.slot, null);
    assert.equal(body.at.teachingWeek, week);
    assert.deepEqual(body.rooms, []);
    assert.deepEqual(body.counts, { free: 0, busy: 0, total: 6 });
  }
});

test('now, between slots: the next slot today', async (t) => {
  const { get } = setup(t, { now: '2026-12-06T11:20:00Z' }); // 13:20, lunch break
  const { body } = await get('/availability');
  assert.equal(body.at.slot, 4); assert.equal(body.at.inProgress, false);
  assert.equal(body.rooms.some((row) => row.location === 'C5.205'), false); // its tutorial is in slot 4
});

test('availability refuses bad queries, Fridays, dates outside teaching and a missing active term', async (t) => {
  const { get } = setup(t);
  const refused = async (path, status, code) => {
    const response = await get(path);
    assert.equal(response.status, status, path);
    assert.equal(response.body.code, code, path);
    assert.equal(typeof response.body.error, 'string');
  };
  await refused('/availability?date=2026-12-08', 400, 'INVALID_QUERY');
  await refused('/availability?slot=2', 400, 'INVALID_QUERY');
  await refused('/availability?date=2026-12-08&slot=6', 400, 'INVALID_QUERY');
  await refused('/availability?date=2026-02-30&slot=1', 400, 'INVALID_QUERY');
  await refused('/availability?type=OFFICE', 400, 'INVALID_QUERY');
  await refused('/availability?capacity=5', 400, 'INVALID_QUERY');
  await refused('/availability?date=2026-12-11&slot=1', 400, 'NOT_A_TEACHING_DAY');
  await refused('/availability?date=2026-12-13&slot=1', 409, 'OUTSIDE_TEACHING_PERIOD');
  assert.equal((await get('/availability', null)).status, 401);
});

test('without an active term the finder says so', async (t) => {
  const { get } = setup(t, { term: null });
  const { status, body } = await get('/availability');
  assert.equal(status, 409);
  assert.equal(body.code, 'NO_ACTIVE_TERM');
});

test('every signed-in role can search, including administrators', async (t) => {
  const { get } = setup(t);
  assert.equal((await get('/availability', USERS.admin)).status, 200);
  assert.equal((await get(`/${room('H5')}/timetable`, USERS.admin)).status, 200);
});

test('a room\'s timetable lists its classes by day and slot, with the current week', async (t) => {
  const { get } = setup(t);
  const { status, body } = await get(`/${room('H5')}/timetable`);
  assert.equal(status, 200);
  assert.deepEqual(body.room, { id: room('H5'), location: 'H5', type: 'LECTURE', building: 'H', floor: null });
  assert.deepEqual(body.term, { id: TERM._id, name: 'Winter 2026' });
  assert.equal(body.today, '2026-12-06');
  assert.deepEqual(body.currentWeek, { teachingWeek: 9, weekParity: 'ODD' });
  assert.deepEqual(body.sessions, [
    { day: 'sunday', slot: 5, startTime: '15:45', endTime: '17:15', weekPattern: 'EVERY_WEEK', courseCode: 'CSEN701',
      courseName: 'Embedded Systems', componentType: 'LECTURE', groupNumber: 3, tutorialNumber: null, elective: false, instructor: 'Dr. Amr' },
    { day: 'wednesday', slot: 1, startTime: '08:15', endTime: '09:45', weekPattern: 'EVERY_WEEK', courseCode: 'CSEN911',
      courseName: 'Robotics', componentType: 'LECTURE', groupNumber: 1, tutorialNumber: null, elective: true, instructor: 'Dr. Mona' },
  ]);
  const tutorialRoom = (await get(`/${room('C5.204')}/timetable`)).body.sessions;
  assert.deepEqual(tutorialRoom.map((row) => [row.day, row.slot, row.weekPattern, row.tutorialNumber]), [['sunday', 3, 'ODD_WEEKS', 2]]);
});

test('a room timetable outside teaching has no current week; bad ids and unknown rooms are refused', async (t) => {
  const { get } = setup(t, { now: '2026-12-20T08:00:00Z' });
  assert.equal((await get(`/${room('C4.101')}/timetable`)).body.currentWeek, null);
  assert.deepEqual([(await get('/not-an-id/timetable')).status, (await get('/not-an-id/timetable')).body.code], [400, 'INVALID_ID']);
  const missing = await get(`/${id(99)}/timetable`);
  assert.deepEqual([missing.status, missing.body.code], [404, 'ROOM_NOT_FOUND']);
  const extra = await get(`/${room('C4.101')}/timetable?week=ODD`);
  assert.deepEqual([extra.status, extra.body.code], [400, 'INVALID_QUERY']);
});

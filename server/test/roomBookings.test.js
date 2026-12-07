import assert from 'node:assert/strict';
import test from 'node:test';
import { TERM, USERS, id, room, setup } from './roomFinderFixture.js';

// Run with: node --import ./test/noDatabase.js --test test/roomBookings.test.js
// The clock is Sunday 6 Dec 2026, 11:50 in Cairo (slot 3, teaching week 9, odd) unless a test says otherwise.
const book = (fixture, userId, body) => fixture.call('POST', '/room-bookings', userId, body);
const seeded = (who, location, date, slot, extra = {}) => ({ room: room(location), user: USERS[who], date, slot,
  bookedBy: { fullName: { student: 'Mariam Adel', student2: 'Omar Fathy', staff: 'Eng. Sara Kamal', coordinator: 'Dr. Laila Mostafa' }[who],
    role: { student: 'normal_student', student2: 'normal_student', staff: 'staff', coordinator: 'coordinator' }[who] },
  academicTerm: TERM._id, ...extra });
async function refused(response, status, code) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  assert.equal(response.body.code, code);
  assert.equal(typeof response.body.error, 'string');
}

test('a student books a free room for the rest of the current slot; others then see it as booked', async (t) => {
  const fixture = setup(t);
  const { status, body } = await book(fixture, USERS.student, { roomId: room('C5.205'), date: '2026-12-06', slots: [3], purpose: '  CSEN 704 project ' });
  assert.equal(status, 201);
  assert.equal(body.bookings.length, 1);
  const [booking] = body.bookings;
  assert.deepEqual({ ...booking, id: undefined, createdAt: undefined }, { id: undefined, createdAt: undefined,
    room: { id: room('C5.205'), location: 'C5.205', type: 'TUTORIAL', building: 'C5', floor: 2 },
    date: '2026-12-06', day: 'sunday', slot: 3, startTime: '11:45', endTime: '13:15',
    purpose: 'CSEN 704 project', status: 'ACTIVE', ended: false, cancelledAt: null });
  assert.equal(fixture.store.length, 1);
  assert.deepEqual({ bookedBy: fixture.store[0].bookedBy, oneRoomPerSlot: fixture.store[0].oneRoomPerSlot, term: fixture.store[0].academicTerm },
    { bookedBy: { fullName: 'Mariam Adel', role: 'normal_student' }, oneRoomPerSlot: true, term: TERM._id });
  assert.equal(fixture.transactions.length, 1); // inserted inside a transaction

  const mine = (await fixture.get('/availability?status=ALL')).body.rooms.find((row) => row.location === 'C5.205');
  assert.deepEqual([mine.status, mine.canBook, mine.occupiedBy], ['BUSY', false, { kind: 'BOOKING', bookingId: booking.id, mine: true,
    bookedBy: { fullName: 'Mariam Adel', role: 'normal_student' }, purpose: 'CSEN 704 project' }]);
  // Another student's booking shows only that the room is booked
  const theirs = (await fixture.get('/availability?status=ALL', USERS.student2)).body.rooms.find((row) => row.location === 'C5.205');
  assert.deepEqual(theirs.occupiedBy, { kind: 'BOOKING', bookingId: null, mine: false, bookedBy: null, purpose: null });
});

test('a slot can be booked until it ends, not after', async (t) => {
  const fixture = setup(t, { now: '2026-12-06T10:30:00Z' }); // 12:30, halfway through slot 3
  assert.equal((await book(fixture, USERS.student, { roomId: room('C4.101'), date: '2026-12-06', slots: [3] })).status, 201);
  fixture.clock.now = '2026-12-06T11:20:00Z'; // 13:20, slot 3 is over
  await refused(await book(fixture, USERS.student2, { roomId: room('C5.205'), date: '2026-12-06', slots: [3] }), 409, 'SLOT_ENDED');
  await refused(await book(fixture, USERS.student2, { roomId: room('C5.205'), date: '2026-12-05', slots: [3] }), 409, 'SLOT_ENDED');
});

test('classes win: a room with a class in that slot cannot be booked, using that week\'s parity', async (t) => {
  const fixture = setup(t);
  const busy = await book(fixture, USERS.student, { roomId: room('C5.204'), date: '2026-12-06', slots: [3] }); // odd-week tutorial
  await refused(busy, 409, 'ROOM_OCCUPIED_BY_CLASS');
  assert.match(busy.body.error, /C5\.204 has a tutorial of CSEN701 in slot 3/);
  // C7.220's lab is in even weeks; this is an odd week
  assert.equal((await book(fixture, USERS.student, { roomId: room('C7.220'), date: '2026-12-06', slots: [3] })).status, 201);
});

test('lecture halls and several slots at once are for coordinators only; administrators do not book', async (t) => {
  const fixture = setup(t);
  for (const who of ['student', 'advising', 'staff', 'advisor']) {
    await refused(await book(fixture, USERS[who], { roomId: room('H5'), date: '2026-12-07', slots: [1] }), 403, 'HALL_COORDINATOR_ONLY');
  }
  await refused(await book(fixture, USERS.staff, { roomId: room('C4.101'), date: '2026-12-07', slots: [1, 2] }), 403, 'MULTIPLE_SLOTS_COORDINATOR_ONLY');
  await refused(await book(fixture, USERS.admin, { roomId: room('C4.101'), date: '2026-12-07', slots: [1] }), 403, 'BOOKING_NOT_ALLOWED');
  // Staff book normal rooms, e.g. for office hours
  assert.equal((await book(fixture, USERS.staff, { roomId: room('C4.101'), date: '2026-12-07', slots: [1], purpose: 'Office hours' })).status, 201);
  assert.equal(fixture.store.length, 1);

  const rules = (await fixture.get('/availability', USERS.admin)).body;
  assert.deepEqual(rules.bookingRules, { canBook: false, canBookHalls: false, multipleSlots: false, lastBookableDate: null, upcomingLimit: null });
  assert.equal(rules.rooms.some((row) => row.canBook), false);
});

test('a coordinator books any slots of a day in one request, e.g. two quiz versions in slots 1 and 5', async (t) => {
  const fixture = setup(t);
  const { status, body } = await book(fixture, USERS.coordinator, { roomId: room('H12'), date: '2026-12-07', slots: [5, 1], purpose: 'CSEN 701 quiz' });
  assert.equal(status, 201);
  assert.deepEqual(body.bookings.map((row) => [row.room.location, row.date, row.slot, row.purpose]),
    [['H12', '2026-12-07', 1, 'CSEN 701 quiz'], ['H12', '2026-12-07', 5, 'CSEN 701 quiz']]);
  assert.deepEqual(fixture.store.map((row) => row.oneRoomPerSlot), [false, false]);
  // and may hold another hall in the same slot
  assert.equal((await book(fixture, USERS.coordinator, { roomId: room('H5'), date: '2026-12-07', slots: [1] })).status, 201);
  const rules = (await fixture.get('/availability', USERS.coordinator)).body;
  assert.deepEqual(rules.bookingRules, { canBook: true, canBookHalls: true, multipleSlots: true, lastBookableDate: '2026-12-11', upcomingLimit: null });
  assert.equal(rules.rooms.find((row) => row.location === 'H5').canBook, true);
});

test('several slots are booked together or not at all', async (t) => {
  const fixture = setup(t, { bookings: [seeded('coordinator', 'H12', '2026-12-07', 2)] });
  await refused(await book(fixture, USERS.coordinator, { roomId: room('H12'), date: '2026-12-07', slots: [1, 2, 3] }), 409, 'ROOM_ALREADY_BOOKED');
  await refused(await book(fixture, USERS.coordinator, { roomId: room('H5'), date: '2026-12-06', slots: [4, 5] }), 409, 'ROOM_OCCUPIED_BY_CLASS');
  assert.equal(fixture.store.length, 1); // nothing was added
});

test('a room booked by someone else cannot be booked; two people pressing Book at once get one booking', async (t) => {
  const fixture = setup(t, { bookings: [seeded('student2', 'C4.101', '2026-12-07', 2)] });
  await refused(await book(fixture, USERS.student, { roomId: room('C4.101'), date: '2026-12-07', slots: [2] }), 409, 'ROOM_ALREADY_BOOKED');
  const both = await Promise.all([USERS.student, USERS.staff].map((userId) =>
    book(fixture, userId, { roomId: room('C5.205'), date: '2026-12-08', slots: [1] })));
  assert.deepEqual(both.map((row) => row.status).sort(), [201, 409]);
  assert.equal(both.find((row) => row.status === 409).body.code, 'ROOM_ALREADY_BOOKED');
  assert.equal(fixture.store.filter((row) => row.room === room('C5.205')).length, 1);
});

test('students and staff hold one room per slot', async (t) => {
  const fixture = setup(t, { bookings: [seeded('staff', 'C4.101', '2026-12-07', 1)] });
  await refused(await book(fixture, USERS.staff, { roomId: room('C5.205'), date: '2026-12-07', slots: [1] }), 409, 'ALREADY_BOOKED_THIS_SLOT');
  assert.equal((await book(fixture, USERS.staff, { roomId: room('C5.205'), date: '2026-12-07', slots: [2] })).status, 201);
  // Two rooms for the same slot at the same moment: one is booked, the other refused with the right reason
  const both = await Promise.all(['C4.101', 'C7.220'].map((location) =>
    book(fixture, USERS.student, { roomId: room(location), date: '2026-12-08', slots: [3] })));
  assert.deepEqual(both.map((row) => row.status).sort(), [201, 409]);
  assert.equal(both.find((row) => row.status === 409).body.code, 'ALREADY_BOOKED_THIS_SLOT');
});

test('students hold at most 2 upcoming bookings; past and cancelled ones do not count; staff have no cap', async (t) => {
  const fixture = setup(t, { bookings: [
    seeded('student', 'C4.101', '2026-12-06', 1), // ended this morning
    seeded('student', 'C4.101', '2026-12-07', 3, { status: 'CANCELLED', cancelledAt: new Date('2026-12-05T10:00:00Z') }),
    seeded('student', 'C5.205', '2026-12-07', 1),
    seeded('staff', 'C4.101', '2026-12-08', 1), seeded('staff', 'C4.101', '2026-12-08', 2), seeded('staff', 'C4.101', '2026-12-08', 3),
  ] });
  assert.equal((await book(fixture, USERS.student, { roomId: room('C7.220'), date: '2026-12-06', slots: [3] })).status, 201);
  const third = await book(fixture, USERS.student, { roomId: room('C7.220'), date: '2026-12-09', slots: [2] });
  await refused(third, 409, 'BOOKING_LIMIT_REACHED');
  assert.match(third.body.error, /2 upcoming bookings/);
  assert.equal((await book(fixture, USERS.staff, { roomId: room('C4.101'), date: '2026-12-08', slots: [4] })).status, 201);
});

test('students and staff book up to 7 days ahead, coordinators until teaching ends', async (t) => {
  const fixture = setup(t, { now: '2026-11-29T07:00:00Z' }); // Sunday 29 Nov, 09:00
  await refused(await book(fixture, USERS.student, { roomId: room('C4.101'), date: '2026-12-07', slots: [1] }), 409, 'OUTSIDE_BOOKING_WINDOW');
  await refused(await book(fixture, USERS.staff, { roomId: room('C4.101'), date: '2026-12-07', slots: [1] }), 409, 'OUTSIDE_BOOKING_WINDOW');
  assert.equal((await book(fixture, USERS.student, { roomId: room('C4.101'), date: '2026-12-06', slots: [1] })).status, 201);
  assert.equal((await book(fixture, USERS.coordinator, { roomId: room('H12'), date: '2026-12-10', slots: [1] })).status, 201);
  await refused(await book(fixture, USERS.coordinator, { roomId: room('H12'), date: '2026-12-13', slots: [1] }), 409, 'OUTSIDE_TEACHING_PERIOD');
  const later = (await fixture.get('/availability?date=2026-12-07&slot=1')).body;
  assert.equal(later.bookingRules.lastBookableDate, '2026-12-06');
  assert.equal(later.rooms.some((row) => row.canBook), false);
});

test('booking requests are validated', async (t) => {
  const fixture = setup(t);
  const base = { roomId: room('C4.101'), date: '2026-12-07', slots: [1] };
  for (const body of [{}, { ...base, slots: [] }, { ...base, slots: [6] }, { ...base, slots: [2, 2] }, { ...base, slots: 1 },
    { ...base, date: '7/12/2026' }, { ...base, roomId: 'abc' }, { ...base, purpose: 'x'.repeat(201) }, { ...base, userId: USERS.student2 }]) {
    await refused(await book(fixture, USERS.student, body), 400, 'INVALID_REQUEST');
  }
  await refused(await book(fixture, USERS.student, { ...base, date: '2026-12-11' }), 400, 'NOT_A_TEACHING_DAY');
  await refused(await book(fixture, USERS.student, { ...base, roomId: id(99) }), 404, 'ROOM_NOT_FOUND');
  assert.equal((await book(fixture, null, base)).status, 401);
  assert.equal(fixture.store.length, 0);
});

test('free until counts bookings; staff and coordinator bookings show who and why', async (t) => {
  const fixture = setup(t, { bookings: [
    seeded('staff', 'C4.101', '2026-12-06', 5, { purpose: 'Office hours' }),
    seeded('coordinator', 'H5', '2026-12-06', 3, { purpose: 'CSEN 701 quiz' }),
  ] });
  const { rooms } = (await fixture.get('/availability?status=ALL')).body;
  assert.deepEqual(rooms.find((row) => row.location === 'C4.101').freeUntil, { slot: 5, time: '15:45' });
  assert.deepEqual(rooms.find((row) => row.location === 'H5').occupiedBy, { kind: 'BOOKING', bookingId: null, mine: false,
    bookedBy: { fullName: 'Dr. Laila Mostafa', role: 'coordinator' }, purpose: 'CSEN 701 quiz' });

  const timetable = (await fixture.get(`/${room('C4.101')}/timetable`)).body.bookings;
  assert.deepEqual(timetable, [{ date: '2026-12-06', day: 'sunday', slot: 5, startTime: '15:45', endTime: '17:15', bookingId: null, mine: false,
    bookedBy: { fullName: 'Eng. Sara Kamal', role: 'staff' }, purpose: 'Office hours' }]);
});

test('a room timetable lists upcoming bookings only, students\' without details', async (t) => {
  const fixture = setup(t, { bookings: [
    seeded('student2', 'C5.205', '2026-12-06', 1), // ended
    seeded('student2', 'C5.205', '2026-12-08', 2, { purpose: 'Revision' }),
    seeded('student', 'C5.205', '2026-12-07', 5, { purpose: 'Project' }),
    seeded('student', 'C5.205', '2026-12-09', 1, { status: 'CANCELLED' }),
  ] });
  const { bookings } = (await fixture.get(`/${room('C5.205')}/timetable`)).body;
  assert.deepEqual(bookings.map((row) => [row.date, row.slot, row.mine, row.bookedBy?.fullName ?? null, row.purpose]),
    [['2026-12-07', 5, true, 'Mariam Adel', 'Project'], ['2026-12-08', 2, false, null, null]]);
  assert.equal(typeof bookings[0].bookingId, 'string');
});

test('my bookings: upcoming soonest first; past and cancelled newest first; only my own', async (t) => {
  const fixture = setup(t, { bookings: [
    seeded('student', 'C4.101', '2026-12-08', 2),
    seeded('student', 'C5.205', '2026-12-06', 1), // ended
    seeded('student', 'C7.220', '2026-12-07', 4, { status: 'CANCELLED', cancelledAt: new Date('2026-12-05T10:00:00Z') }),
    seeded('student', 'C7.220', '2026-12-06', 4),
    seeded('student2', 'C4.101', '2026-12-07', 1),
  ] });
  const list = async (when) => (await fixture.call('GET', `/room-bookings/me${when ? `?when=${when}` : ''}`)).body.bookings
    .map((row) => [row.room.location, row.date, row.slot, row.status, row.ended]);
  assert.deepEqual(await list(), [['C7.220', '2026-12-06', 4, 'ACTIVE', false], ['C4.101', '2026-12-08', 2, 'ACTIVE', false]]);
  assert.deepEqual(await list('PAST'), [['C7.220', '2026-12-07', 4, 'CANCELLED', false], ['C5.205', '2026-12-06', 1, 'ACTIVE', true]]);
  assert.equal((await list('ALL')).length, 4);
  await refused(await fixture.call('GET', '/room-bookings/me?when=SOON'), 400, 'INVALID_QUERY');
  assert.deepEqual((await fixture.call('GET', '/room-bookings/me', USERS.admin)).body, { bookings: [] });
});

test('I can cancel my own booking until its slot ends; it is kept as cancelled and the room is free again', async (t) => {
  const fixture = setup(t, { bookings: [
    seeded('student', 'C4.101', '2026-12-06', 3), seeded('student', 'C5.205', '2026-12-06', 1), seeded('student2', 'C7.220', '2026-12-07', 1),
  ] });
  const [running, ended, theirs] = fixture.store.map((row) => row._id);
  const { status, body } = await fixture.call('DELETE', `/room-bookings/${running}`);
  assert.equal(status, 200);
  assert.deepEqual([body.booking.id, body.booking.status, body.booking.cancelledAt, body.booking.room.location],
    [running, 'CANCELLED', '2026-12-06T09:50:00.000Z', 'C4.101']);
  assert.equal(fixture.store[0].status, 'CANCELLED');
  assert.equal((await fixture.get('/availability')).body.rooms.some((row) => row.location === 'C4.101'), true);

  await refused(await fixture.call('DELETE', `/room-bookings/${running}`), 409, 'BOOKING_ALREADY_CANCELLED');
  await refused(await fixture.call('DELETE', `/room-bookings/${ended}`), 409, 'BOOKING_ENDED');
  await refused(await fixture.call('DELETE', `/room-bookings/${theirs}`), 404, 'BOOKING_NOT_FOUND');
  await refused(await fixture.call('DELETE', '/room-bookings/nope'), 400, 'INVALID_ID');
  assert.equal(fixture.store[2].status, 'ACTIVE');
});

// Shared database-disabled setup for the GUC Room Finder tests (roomAvailability, roomBookings).
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import roomRoutes from '../routes/roomRoutes.js';
import roomBookingRoutes from '../routes/roomBookingRoutes.js';
import User from '../models/userModel.js';
import Room from '../models/roomModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import LectureScheduleTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialScheduleTemplate from '../models/tutorialScheduleTemplateModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import RoomBooking from '../models/roomBookingModel.js';
import { emptyDays } from '../config/generatedTimetable.js';
import { roomFinderClock } from '../config/roomFinder.js';

const SECRET = 'room-finder-isolated-test-secret';
export const id = (n) => String(n).padStart(24, 'a');
export const USERS = {
  student: id(1), admin: id(2), student2: id(3), advising: id(4), staff: id(5), advisor: id(6), coordinator: id(7),
};
const ROLES = { student: 'normal_student', admin: 'administrator', student2: 'normal_student', advising: 'advising_student',
  staff: 'staff', advisor: 'advisor', coordinator: 'coordinator' };
const NAMES = { student: 'Mariam Adel', admin: 'Admin User', student2: 'Omar Fathy', advising: 'Youssef Nabil',
  staff: 'Eng. Sara Kamal', advisor: 'Dr. Hany Saleh', coordinator: 'Dr. Laila Mostafa' };
export const TERM = { _id: id(9), name: 'Winter 2026', isActive: true,
  teachingStart: new Date('2026-10-12T00:00:00Z'), teachingEnd: new Date('2026-12-11T00:00:00Z') };
export const ROOMS = [
  { _id: id(21), roomType: 'LECTURE', roomLocation: 'H12' },
  { _id: id(22), roomType: 'LECTURE', roomLocation: 'H5' },
  { _id: id(23), roomType: 'TUTORIAL', roomLocation: 'C5.204' },
  { _id: id(24), roomType: 'TUTORIAL', roomLocation: 'C5.205' },
  { _id: id(25), roomType: 'LAB', roomLocation: 'C7.220' },
  { _id: id(26), roomType: 'TUTORIAL', roomLocation: 'C4.101' },
];
export const room = (location) => ROOMS.find((row) => row.roomLocation === location)._id;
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

// A chainable, awaitable stand-in for a Mongoose query; populate('room') swaps the room id for the room
function query(result) {
  let withRoom = false;
  const chain = { select: () => chain, lean: () => chain, sort: () => chain,
    populate: (path) => { if (path === 'room') withRoom = true; return chain; },
    then: (resolve, reject) => Promise.resolve(typeof result === 'function' ? result() : result)
      .then((value) => {
        const swap = (row) => row && withRoom ? { ...row, room: ROOMS.find((entry) => entry._id === String(row.room)) ?? null } : row;
        return Array.isArray(value) ? value.map(swap) : swap(value);
      }).then(resolve, reject) };
  return chain;
}

// Enough of MongoDB's filter language for the queries the Room Finder sends
function matches(row, filter) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some((part) => matches(row, part));
    const value = row[key];
    if (condition && typeof condition === 'object' && !(condition instanceof mongoose.Types.ObjectId)) {
      if ('$in' in condition) return condition.$in.some((entry) => String(entry) === String(value));
      if ('$gte' in condition) return value >= condition.$gte;
      if ('$ne' in condition) return value !== condition.$ne;
    }
    return String(value) === String(condition);
  });
}

export function setup(t, { now = '2026-12-06T09:50:00Z', term = TERM, bookings = [] } = {}) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  t.after(() => { if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret; });
  const forbidden = () => { throw new Error('Database access is forbidden in room finder tests'); };
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);

  const users = Object.fromEntries(Object.entries(USERS).map(([key, userId]) => [userId,
    { _id: userId, role: ROLES[key], fullName: NAMES[key], isActive: true, tokenVersion: 0 }]));
  t.mock.method(User, 'findById', (userId) => query(users[String(userId)] ?? null));
  const filters = [];
  const clock = { now };
  t.mock.method(roomFinderClock, 'now', () => new Date(clock.now));
  t.mock.method(AcademicTerm, 'findOne', (filter) => { filters.push(['term', filter]); return query(term); });
  t.mock.method(LectureScheduleTemplate, 'find', (filter) => { filters.push(['lectures', filter]); return query(LECTURES); });
  t.mock.method(TutorialScheduleTemplate, 'find', (filter) => { filters.push(['tutorials', filter]); return query(TUTORIALS); });
  t.mock.method(ElectiveSchedule, 'find', (filter) => { filters.push(['electives', filter]); return query(ELECTIVES); });
  t.mock.method(CourseOffering, 'find', () => query(OFFERINGS));
  t.mock.method(Room, 'find', () => query(ROOMS));
  t.mock.method(Room, 'findById', (roomId) => query(ROOMS.find((row) => row._id === String(roomId)) ?? null));

  // In-memory RoomBookings that enforce the model's schema and its two partial unique indexes
  let next = 100;
  const store = bookings.map((row) => ({ _id: id(next++), status: 'ACTIVE', purpose: null, cancelledAt: null,
    oneRoomPerSlot: row.bookedBy?.role !== 'coordinator', createdAt: new Date('2026-12-01T08:00:00Z'), ...row }));
  const transactions = [];
  t.mock.method(RoomBooking, 'find', (filter) => query(() => store.filter((row) => matches(row, filter)).map((row) => ({ ...row }))));
  t.mock.method(RoomBooking, 'findOne', (filter) => query(() => {
    const row = store.find((entry) => matches(entry, filter)); return row ? { ...row } : null;
  }));
  t.mock.method(RoomBooking, 'findOneAndUpdate', (filter, update) => query(() => {
    const row = store.find((entry) => matches(entry, filter));
    if (!row) return null;
    Object.assign(row, update.$set);
    return { ...row };
  }));
  t.mock.method(RoomBooking, 'insertMany', async (documents, options) => {
    transactions.push(options?.session ?? null);
    const added = [];
    for (const document of documents) {
      const model = new RoomBooking(document);
      await model.validate(); // the real schema: rejects unknown fields and invalid values
      added.push({ ...model.toObject(), _id: id(next++), room: String(document.room), user: String(document.user),
        academicTerm: String(document.academicTerm), createdAt: new Date(clock.now) });
    }
    const active = [...store.filter((row) => row.status === 'ACTIVE')];
    for (const row of added) {
      // Shaped like the driver's real insertMany refusal: the index is named only in the message
      const clash = (index, same) => active.find(same) && Object.assign(new Error(
        `E11000 duplicate key error collection: test.RoomBookings index: ${index} dup key: { }`), { code: 11000 });
      const error = clash('room_1_date_1_slot_1', (other) => other.room === row.room && other.date === row.date && other.slot === row.slot)
        || (row.oneRoomPerSlot && clash('user_1_date_1_slot_1',
          (other) => other.oneRoomPerSlot && other.user === row.user && other.date === row.date && other.slot === row.slot));
      if (error) throw error; // nothing is stored: the transaction is all or nothing
      active.push(row);
    }
    store.push(...added);
    return added.map((row) => ({ ...row, toObject: () => ({ ...row }) }));
  });
  t.mock.method(mongoose, 'startSession', async () => ({
    withTransaction: async (work) => work(), endSession: async () => {},
  }));

  const app = express();
  app.use(express.json());
  app.use('/api/rooms', roomRoutes);
  app.use('/api/room-bookings', roomBookingRoutes);
  const server = app.listen(0);
  t.after(() => server.close());
  const call = async (method, path, userId = USERS.student, body) => {
    const headers = { 'content-type': 'application/json',
      ...(userId ? { authorization: `Bearer ${jwt.sign({ sub: userId, ver: 0 }, SECRET)}` } : {}) };
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`,
      { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return {
    get: (path, userId) => call('GET', `/rooms${path}`, userId),
    call, store, filters, transactions, clock,
  };
}

import Joi from 'joi';
import mongoose from 'mongoose';
import Room from '../models/roomModel.js';
import RoomBooking from '../models/roomBookingModel.js';
import { STUDENT_ROLES } from '../models/userModel.js';
import { idOf } from '../config/generatedTimetable.js';
import { cairoClock, dayOfDate, roomFinderClock, slotTimes } from '../config/roomFinder.js';
import {
  bookingEnded, bookingRules, chosenSlot, dateSchema, respond, roomFinderContext, roomFinderError, slotSchema, toRoom, validQuery,
} from './roomFinderController.js';

// GUC Room Finder (Sprint 3): book a free room for a slot, list my bookings, cancel one.
const createSchema = Joi.object({
  roomId: Joi.string().trim().hex().length(24).required(),
  date: dateSchema.required(),
  slots: Joi.array().items(slotSchema.required()).min(1).max(5).unique().required(),
  purpose: Joi.string().trim().max(200).allow('', null),
});
const mineSchema = Joi.object({ when: Joi.string().valid('UPCOMING', 'PAST', 'ALL').default('UPCOMING') });

export function toBooking(booking, clock) {
  return {
    id: idOf(booking), room: booking.room?.roomLocation ? toRoom(booking.room) : null,
    date: booking.date, day: dayOfDate(booking.date), ...slotTimes(booking.slot),
    purpose: booking.purpose ?? null, status: booking.status, ended: bookingEnded(booking, clock),
    createdAt: booking.createdAt, cancelledAt: booking.cancelledAt ?? null,
  };
}

// A unique-index refusal from the database. insertMany reports the index only in its message
// ("... index: room_1_date_1_slot_1 dup key ..."), so the index is recognised by name.
function duplicateBooking(error) {
  if (error?.code !== 11000) return error;
  const roomIndex = Boolean(error.keyPattern?.room) || /room_1_date_1_slot_1/.test(String(error.message ?? error.errmsg ?? ''));
  return roomIndex
    ? roomFinderError(409, 'ROOM_ALREADY_BOOKED', 'Someone has just booked this room for that slot')
    : roomFinderError(409, 'ALREADY_BOOKED_THIS_SLOT', 'You already have a room booked in that slot');
}

// POST /api/room-bookings { roomId, date, slots, purpose? }
export async function createRoomBooking(req, res) {
  return respond(res, async () => {
    const user = req.user;
    if (user.role === 'administrator') throw roomFinderError(403, 'BOOKING_NOT_ALLOWED', 'Administrators cannot book rooms');
    const value = validQuery(createSchema, req.body, 'INVALID_REQUEST');
    const coordinator = user.role === 'coordinator';
    if (value.slots.length > 1 && !coordinator) {
      throw roomFinderError(403, 'MULTIPLE_SLOTS_COORDINATOR_ONLY', 'Only coordinators can book several slots at once');
    }
    const room = await Room.findById(value.roomId).lean();
    if (!room) throw roomFinderError(404, 'ROOM_NOT_FOUND', 'Room not found');
    if (room.roomType === 'LECTURE' && !coordinator) {
      throw roomFinderError(403, 'HALL_COORDINATOR_ONLY', 'Only coordinators can book lecture halls');
    }

    const context = await roomFinderContext();
    const { term, clock } = context;
    const slots = [...value.slots].sort((a, b) => a - b);
    const moments = slots.map((slot) => chosenSlot({ date: value.date, slot }, term, clock));
    const over = moments.find((at) => at.ended);
    if (over) throw roomFinderError(409, 'SLOT_ENDED', `Slot ${over.slot} on ${value.date} has already ended`);
    const rules = bookingRules(user.role, term, clock);
    if (value.date > rules.lastBookableDate) {
      throw roomFinderError(409, 'OUTSIDE_BOOKING_WINDOW', `You can book up to ${rules.lastBookableDate}`);
    }
    for (const at of moments) {
      const lesson = context.occupancy.classAt(room._id, at.day, at.slot, at.weekParity);
      if (lesson) {
        const code = context.courses.get(lesson.courseOffering)?.code;
        throw roomFinderError(409, 'ROOM_OCCUPIED_BY_CLASS',
          `${room.roomLocation} has a ${lesson.componentType.toLowerCase()}${code ? ` of ${code}` : ''} in slot ${at.slot}`);
      }
    }

    const existing = await RoomBooking.find({ status: 'ACTIVE', date: value.date, slot: { $in: slots },
      $or: [{ room: room._id }, { user: user._id }] }).lean();
    const taken = existing.find((booking) => idOf(booking.room) === idOf(room));
    if (taken) throw roomFinderError(409, 'ROOM_ALREADY_BOOKED', `${room.roomLocation} is already booked in slot ${taken.slot}`);
    if (!coordinator && existing.some((booking) => idOf(booking.user) === idOf(user))) {
      throw roomFinderError(409, 'ALREADY_BOOKED_THIS_SLOT', 'You already have a room booked in that slot');
    }
    if (STUDENT_ROLES.includes(user.role)) {
      const upcoming = (await RoomBooking.find({ user: user._id, status: 'ACTIVE', date: { $gte: clock.date } }).lean())
        .filter((booking) => !bookingEnded(booking, clock));
      if (upcoming.length >= rules.upcomingLimit) {
        throw roomFinderError(409, 'BOOKING_LIMIT_REACHED',
          `Students can hold ${rules.upcomingLimit} upcoming bookings; cancel one or wait until one has passed`);
      }
    }

    const purpose = value.purpose?.trim() || null;
    const documents = slots.map((slot) => ({
      room: room._id, user: user._id, bookedBy: { fullName: user.fullName, role: user.role }, academicTerm: term._id,
      date: value.date, slot, purpose, oneRoomPerSlot: !coordinator,
    }));
    // Several slots are booked together or not at all.
    let created;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        created = await RoomBooking.insertMany(documents, { session, ordered: true });
      });
    } catch (error) {
      throw duplicateBooking(error);
    } finally {
      await session.endSession();
    }
    return { bookings: created.map((booking) => toBooking({ ...(booking.toObject?.() ?? booking), room }, clock)) };
  }, 201);
}

// GET /api/room-bookings/me?when=UPCOMING|PAST|ALL
export async function myRoomBookings(req, res) {
  return respond(res, async () => {
    const { when } = validQuery(mineSchema, req.query);
    const clock = cairoClock(roomFinderClock.now());
    const bookings = (await RoomBooking.find({ user: req.user._id }).populate('room').lean()).map((booking) => toBooking(booking, clock));
    const upcoming = (booking) => booking.status === 'ACTIVE' && !booking.ended;
    const chosen = when === 'UPCOMING' ? bookings.filter(upcoming) : when === 'PAST' ? bookings.filter((booking) => !upcoming(booking)) : bookings;
    const order = (a, b) => a.date.localeCompare(b.date) || a.slot - b.slot;
    return { bookings: chosen.sort(when === 'UPCOMING' ? order : (a, b) => order(b, a)) };
  });
}

// DELETE /api/room-bookings/:bookingId - cancel my booking before its slot ends; it stays in history as CANCELLED.
export async function cancelRoomBooking(req, res) {
  return respond(res, async () => {
    if (!/^[a-f\d]{24}$/i.test(req.params.bookingId)) throw roomFinderError(400, 'INVALID_ID', 'Invalid booking id');
    const mine = { _id: req.params.bookingId, user: req.user._id };
    const booking = await RoomBooking.findOne(mine).lean();
    if (!booking) throw roomFinderError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
    if (booking.status === 'CANCELLED') throw roomFinderError(409, 'BOOKING_ALREADY_CANCELLED', 'This booking is already cancelled');
    const now = roomFinderClock.now();
    const clock = cairoClock(now);
    if (bookingEnded(booking, clock)) throw roomFinderError(409, 'BOOKING_ENDED', 'This booking\'s slot has already ended');
    // Matching ACTIVE makes a second cancellation fail instead of overwriting the first
    const cancelled = await RoomBooking.findOneAndUpdate({ ...mine, status: 'ACTIVE' },
      { $set: { status: 'CANCELLED', cancelledAt: now } }, { returnDocument: 'after' }).populate('room').lean();
    if (!cancelled) throw roomFinderError(409, 'BOOKING_ALREADY_CANCELLED', 'This booking is already cancelled');
    return { booking: toBooking(cancelled, clock) };
  });
}

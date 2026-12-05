import mongoose from 'mongoose';

// GUC Room Finder (Sprint 3): one booked room for one slot on one date.
export const BOOKING_STATUSES = Object.freeze(['ACTIVE', 'CANCELLED']);

const schema = new mongoose.Schema({
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true, immutable: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  // Snapshot at booking time, shown to others for staff and coordinator bookings
  bookedBy: { type: new mongoose.Schema({
    fullName: { type: String, required: true, trim: true },
    role: { type: String, required: true },
  }, { _id: false, strict: 'throw' }), required: true, immutable: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  // Cairo calendar day, YYYY-MM-DD
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, immutable: true },
  slot: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger, immutable: true },
  purpose: { type: String, trim: true, maxlength: 200, default: null },
  // Students and staff hold one room per slot; coordinators may hold several (e.g. quiz versions)
  oneRoomPerSlot: { type: Boolean, required: true, immutable: true },
  status: { type: String, enum: BOOKING_STATUSES, default: 'ACTIVE', required: true },
  cancelledAt: { type: Date, default: null },
}, { strict: 'throw', timestamps: true });

// Only one active booking per room and slot, even when two people book at the same moment.
schema.index({ room: 1, date: 1, slot: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE' } });
schema.index({ user: 1, date: 1, slot: 1 }, { unique: true, partialFilterExpression: { status: 'ACTIVE', oneRoomPerSlot: true } });
schema.index({ date: 1, status: 1 });

export default mongoose.model('RoomBooking', schema, 'RoomBookings');

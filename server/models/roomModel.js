import mongoose from 'mongoose';

export const ROOM_TYPES = Object.freeze(['LECTURE', 'TUTORIAL', 'LAB']);

const roomSchema = new mongoose.Schema({
  roomType: { type: String, required: true, enum: ROOM_TYPES },
  roomLocation: { type: String, required: true, trim: true, unique: true },
});

export default mongoose.model('Room', roomSchema);

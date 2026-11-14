import mongoose from 'mongoose';

// #116 - A student's connection to their Google Calendar. Only an encrypted OAuth refresh token is kept;
// the platform never asks for or stores the calendar password.
const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  provider: { type: String, enum: ['GOOGLE'], default: 'GOOGLE', required: true },
  accountEmail: { type: String, trim: true, default: null },
  refreshToken: { type: String, required: true, select: false },
  connectedAt: { type: Date, required: true },
  // The events created by the last sync, so the next sync replaces them instead of adding duplicates
  eventIds: { type: [String], default: [] },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', default: null },
  lastSyncedAt: { type: Date, default: null },
  // Set while a sync runs, so two syncs at once cannot create duplicate events
  syncStartedAt: { type: Date, default: null },
}, { timestamps: true, collection: 'CalendarConnections' });

export default mongoose.model('CalendarConnection', schema);

import mongoose from 'mongoose';

// #121: one row per advising-deadline reminder sent, so each person gets each reminder once per term,
// even when several servers share the database. Written before the notification and removed if it fails,
// so the next daily run retries.
export const REMINDER_DAYS = [3, 1];

const schema = new mongoose.Schema({
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  daysBefore: { type: Number, enum: REMINDER_DAYS, required: true, immutable: true },
  // How many schedules were still open when the reminder was sent.
  openSchedules: { type: Number, required: true, min: 1, immutable: true },
}, { strict: 'throw', timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ academicTerm: 1, recipient: 1, daysBefore: 1 }, { unique: true });

export default mongoose.model('AdvisingReminder', schema, 'AdvisingReminder');

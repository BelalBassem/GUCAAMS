import mongoose from 'mongoose';

// Automatic history of advising-schedule processing (#81) and reopening (#82), read by #123.
// Entries are written in the same transaction as the status change and never edited.
export const SCHEDULE_ACTIONS = ['PROCESSED', 'REOPENED'];

const schema = new mongoose.Schema({
  draft: { type: mongoose.Schema.Types.ObjectId, ref: 'DraftSchedule', required: true, immutable: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  action: { type: String, enum: SCHEDULE_ACTIONS, required: true, immutable: true },
  // The schedule revision after the action, so each entry names one schedule version.
  scheduleRevision: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  // The staff account, plus its name, email and role at the time, which later account changes must not rewrite.
  performedBy: {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    fullName: { type: String, required: true, immutable: true },
    email: { type: String, required: true, immutable: true },
    role: { type: String, enum: ['advisor', 'coordinator'], required: true, immutable: true },
  },
  reason: {
    type: String, trim: true, default: null, immutable: true,
    required() { return this.action === 'REOPENED'; },
  },
}, { strict: 'throw', timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ student: 1, createdAt: -1 });
schema.index({ createdAt: -1 });

export default mongoose.model('ScheduleActivity', schema, 'ScheduleActivity');

import mongoose from 'mongoose';

// Team Finder (Sprint 3): a project team of students who take the same course in one term.
// The leader is always a member. A team is OPEN while it has fewer members than its
// capacity and FULL once it reaches it; a full team leaves the course board.
export const TEAM_MIN_SIZE = 2;
export const TEAM_MAX_SIZE = 12;
export const TEAM_STATUSES = ['OPEN', 'FULL'];

const memberSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  joinedAt: { type: Date, required: true },
}, { _id: false, strict: 'throw' });

const schema = new mongoose.Schema({
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  leader: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // The full team size, leader included.
  capacity: { type: Number, required: true, min: TEAM_MIN_SIZE, max: TEAM_MAX_SIZE, validate: Number.isInteger },
  note: { type: String, trim: true, maxlength: 300, default: '' },
  members: { type: [memberSchema], default: [] },
  status: { type: String, enum: TEAM_STATUSES, default: 'OPEN' },
  // Bumped by every write, so edits based on an old read are refused (409 TEAM_CHANGED).
  revision: { type: Number, default: 0, min: 0 },
}, { strict: 'throw', timestamps: true, versionKey: false });

schema.index({ academicTerm: 1, course: 1, status: 1 });
schema.index({ 'members.student': 1 });

export default mongoose.model('Team', schema, 'Teams');

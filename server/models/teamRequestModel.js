import mongoose from 'mongoose';

// Team Finder: a JOIN request (a student asks a team) or an INVITE (a leader asks a
// seeking student). Decided requests are history and are never edited again.
export const TEAM_REQUEST_KINDS = ['JOIN', 'INVITE'];
export const TEAM_REQUEST_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'WITHDRAWN', 'CANCELLED'];

const schema = new mongoose.Schema({
  team: { type: mongoose.Schema.Types.ObjectId, ref: 'Team', required: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  // The student who would join the team (the requester of a JOIN, the invitee of an INVITE).
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: TEAM_REQUEST_KINDS, required: true },
  // Who created it: the student for JOIN, the leader at that time for INVITE.
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  message: { type: String, trim: true, maxlength: 300, default: '' },
  status: { type: String, enum: TEAM_REQUEST_STATUSES, default: 'PENDING' },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  decidedAt: { type: Date },
  // Why the system cancelled it, e.g. TEAM_FULL or JOINED_ANOTHER_TEAM.
  cancelReason: { type: String },
}, { strict: 'throw', timestamps: true, versionKey: false });

// At most one pending request or invite between a team and a student.
schema.index({ team: 1, student: 1 }, {
  unique: true, partialFilterExpression: { status: 'PENDING' }, name: 'one_pending_request_per_team_student',
});
schema.index({ student: 1, academicTerm: 1, course: 1, status: 1 });

export default mongoose.model('TeamRequest', schema, 'TeamRequests');

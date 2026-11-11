import mongoose from 'mongoose';

export const MANDATORY_REMOVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];

const schema = new mongoose.Schema({
  draft: { type: mongoose.Schema.Types.ObjectId, ref: 'DraftSchedule', required: true, immutable: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true, immutable: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  reason: { type: String, trim: true, maxlength: 1000, required: true },
  status: { type: String, enum: MANDATORY_REMOVAL_STATUSES, default: 'PENDING', required: true },
  responseNote: { type: String, trim: true, maxlength: 1000 },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  decidedAt: Date,
}, { strict: 'throw', timestamps: true });

schema.index({ student: 1, academicTerm: 1, course: 1 }, {
  name: 'one_pending_mandatory_removal_per_course_term',
  unique: true,
  partialFilterExpression: { status: 'PENDING' },
});
schema.index({ draft: 1, status: 1 });

export default mongoose.model('MandatoryCourseRemovalRequest', schema);

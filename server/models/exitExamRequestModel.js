import mongoose from 'mongoose';

export const EXIT_EXAM_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'];
// Why the course cannot be placed in the next Winter, Spring or Summer term (#108)
export const EXIT_EXAM_REASON_TYPES = ['NOT_OFFERED', 'NO_VALID_PLACEMENT', 'OTHER'];

// #108, #109, #115 - An advisor's request to replace an advising student's single remaining failed course
// with an exit exam, and the Coordinator's decision on it.
const schema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reasonType: { type: String, enum: EXIT_EXAM_REASON_TYPES, required: true },
  explanation: { type: String, trim: true, required: true, maxlength: 1000 },
  status: { type: String, enum: EXIT_EXAM_STATUSES, default: 'PENDING', required: true },
  responseNote: { type: String, trim: true, maxlength: 1000 },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  decidedAt: Date,
}, { timestamps: true });

schema.index({ student: 1, createdAt: -1 });
// At most one request per student awaits a decision
schema.index({ student: 1 }, { unique: true, partialFilterExpression: { status: 'PENDING' } });

export default mongoose.model('ExitExamRequest', schema);

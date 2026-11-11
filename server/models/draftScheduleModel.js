import mongoose from 'mongoose';

// #62 creates only the identity of the working schedule. Course selection,
// components and the later review/processing lifecycle are separate features.
const schema = new mongoose.Schema({
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  semesterNumber: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
}, { strict: 'throw', timestamps: true, versionKey: false });

schema.index({ student: 1, academicTerm: 1 }, {
  unique: true, name: 'one_draft_schedule_per_student_term',
});

export default mongoose.model('DraftSchedule', schema, 'DraftSchedule');

import mongoose from 'mongoose';

const positiveInteger = { type: Number, required: true, min: 1, validate: Number.isInteger };
const schema = new mongoose.Schema({
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major', required: true },
  semesterNumber: positiveInteger,
  groupNumber: positiveInteger,
  tutorialNumber: positiveInteger,
}, { strict: 'throw', timestamps: true });
schema.index({ student: 1, academicTerm: 1 }, { unique: true });
schema.index({ academicTerm: 1, major: 1, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 });

// Coordinator assignment validates normal-student eligibility and reserved
// capacity under the shared term transaction before writing these references.
export default mongoose.model('StudentSchedule', schema, 'StudentSchedule');

import mongoose from 'mongoose';

// #118: one row per probation warning email, so a student is warned once per probation streak.
// The row is written before the email is sent and removed if sending fails, so the next grade entry retries.
const schema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  // The second consecutive probation semester (Winter/Spring) that triggered the warning.
  term: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  previousTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  // Cumulative GPA at the end of each semester when the warning was sent.
  gpa: { type: Number, required: true, immutable: true },
  previousGpa: { type: Number, required: true, immutable: true },
  email: { type: String, required: true, immutable: true },
}, { strict: 'throw', timestamps: { createdAt: true, updatedAt: false }, versionKey: false });

schema.index({ student: 1, term: 1 }, { unique: true });

export default mongoose.model('ProbationWarning', schema, 'ProbationWarning');

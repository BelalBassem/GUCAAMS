import mongoose from 'mongoose';
import { GERMAN_GRADE_TENTHS } from '../config/studentGpa.js';

const academicRecordSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Course',
      required: true,
    },
    term: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      required: true,
    },
    // Carries an already overdue expected origin into a later catch-up enrollment.
    originTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm' },
    seedProvenance: { type: new mongoose.Schema({
      source: { type: String, enum: ['advising-records'], required: true },
      version: { type: Number, enum: [2], required: true },
      profile: { type: String, required: true },
      fingerprint: { type: String, required: true },
    }, { _id: false }), default: undefined },
    status: {
      type: String,
      enum: ['completed', 'in-progress', 'unattended'],
      required: true,
    },
    grade: {
      type: String,
      trim: true,
    },
    courseworkGrade: { type: String, enum: ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'F'] },
    assessmentHistory: {
      type: [{
        _id: false,
        attemptNumber: { type: Number, enum: [0, 1, 2], required: true },
        term: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
        grade: { type: String, enum: Object.keys(GERMAN_GRADE_TENTHS), required: true },
        recordedAt: { type: Date, required: true },
      }],
      default: undefined,
      validate: { validator: (rows) => !rows || new Set(rows.map((row) => row.attemptNumber)).size === rows.length,
        message: 'Assessment attempt numbers must be unique' },
    },
    gradeCorrections: { type: [{ _id: false, attemptNumber: Number, oldGrade: String, newGrade: String,
      correctedAt: Date, correctedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' } }], default: undefined },
  },
  { timestamps: true }
);

// Index for fast lookups by student
academicRecordSchema.index({ student: 1 });

// Prevent duplicate enrollment in the same course within one term
academicRecordSchema.index({ student: 1, course: 1, term: 1 }, { unique: true });

export default mongoose.model('AcademicRecord', academicRecordSchema);

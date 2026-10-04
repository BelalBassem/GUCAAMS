import mongoose from 'mongoose';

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
    status: {
      type: String,
      enum: ['completed', 'in-progress', 'unattended'],
      required: true,
    },
    grade: {
      type: String,
      trim: true,
    },
  },
  { timestamps: true }
);

// Index for fast lookups by student
academicRecordSchema.index({ student: 1 });

// Prevent duplicate enrollment in the same course within one term
academicRecordSchema.index({ student: 1, course: 1, term: 1 }, { unique: true });

export default mongoose.model('AcademicRecord', academicRecordSchema);

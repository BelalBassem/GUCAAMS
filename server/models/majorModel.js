import mongoose from 'mongoose';

// Last curriculum semester that can carry an elective requirement (the curriculum ends at 10).
export const CURRICULUM_LAST_SEMESTER = 10;

const electiveRequirementSchema = new mongoose.Schema(
  {
    semester: {
      type: Number,
      required: true,
      min: [1, 'Semester must be at least 1'],
      max: [CURRICULUM_LAST_SEMESTER, `Semester must be at most ${CURRICULUM_LAST_SEMESTER}`],
      validate: { validator: Number.isInteger, message: 'Semester must be a whole number' },
    },
    count: {
      type: Number,
      required: true,
      min: [0, 'Elective count cannot be negative'],
      validate: { validator: Number.isInteger, message: 'Elective count must be a whole number' },
    },
  },
  { _id: false }
);

const majorSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    faculty: { type: mongoose.Schema.Types.ObjectId, ref: 'Faculty', required: true },
    // Electives the major requires per curriculum semester (#61), entered by the catalogue
    // owner. Absent = not configured yet. Once set (even []), a semester with no entry needs 0.
    requiredElectivesBySemester: {
      type: [electiveRequirementSchema],
      default: undefined,
      validate: {
        validator: (entries) => entries === undefined
          || new Set(entries.map((entry) => entry.semester)).size === entries.length,
        message: 'Each semester can appear only once',
      },
    },
  },
  { timestamps: true }
);

majorSchema.index({ faculty: 1, name: 1 }, { unique: true });

export default mongoose.model('Major', majorSchema);

import mongoose from 'mongoose';

const preferenceSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    term: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'AcademicTerm',
      required: true,
      index: true,
    },
    preferences: {
      days: {
        type: Map,
        of: String,
        default: {},
      },
      timeRanges: [
        {
          id: String,
          kind: { type: String, enum: ['PREFER', 'AVOID'] },
          from: String,
          to: String,
        },
      ],
      groups: [String],
      note: { type: String, maxLength: 500 },
      priority: [String],
    },
  },
  { timestamps: true }
);

preferenceSchema.index({ student: 1, term: 1 }, { unique: true });

export default mongoose.model('Preference', preferenceSchema);

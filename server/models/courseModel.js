import mongoose from 'mongoose';

export const OFFERING_SEASONS = ['Winter', 'Spring', 'Summer'];

const courseSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    name: { type: String, required: true, trim: true },
    creditHours: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: 'Credit hours must be a positive number',
      },
    },
    courseType: { type: String, required: true, trim: true },
    recommendedSemester: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'Recommended semester must be a positive integer',
      },
    },
    offeringSeasons: {
      type: [{ type: String, enum: OFFERING_SEASONS }],
      required: true,
      validate: {
        validator: (seasons) =>
          Array.isArray(seasons) && seasons.length > 0 && new Set(seasons).size === seasons.length,
        message: 'Select one or more unique offering seasons',
      },
    },
    majors: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Major' }],
      required: true,
      validate: {
        validator: (majors) =>
          Array.isArray(majors) && majors.length > 0 && new Set(majors.map(String)).size === majors.length,
        message: 'Select one or more unique majors',
      },
    },
    prerequisites: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Course' }],
      default: [],
      validate: {
        validator: (courses) => Array.isArray(courses) && new Set(courses.map(String)).size === courses.length,
        message: 'Prerequisites must be unique',
      },
    },
    isArchived: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default mongoose.model('Course', courseSchema);

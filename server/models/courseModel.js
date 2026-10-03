import mongoose from 'mongoose';

export const OFFERING_SEASONS = ['Winter', 'Spring', 'Summer'];

function hoursField(label) {
  return {
    type: Number,
    required: true,
    validate: {
      validator: (value) => Number.isInteger(value) && value >= 0,
      message: `${label} must be a nonnegative integer`,
    },
  };
}

const courseSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    name: { type: String, required: true, trim: true },
    lectureHours: hoursField('Lecture hours'),
    tutorialHours: hoursField('Tutorial hours'),
    labHours: hoursField('Lab hours'),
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

courseSchema.pre('validate', function () {
  if (
    this.lectureHours === 0 &&
    this.tutorialHours === 0 &&
    this.labHours === 0
  ) {
    this.invalidate('lectureHours', 'At least one course hour must be greater than zero');
  }
});

export default mongoose.model('Course', courseSchema);

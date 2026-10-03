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

const recommendedSemesterSchema = new mongoose.Schema(
  {
    major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major', required: true },
    semester: {
      type: Number,
      required: true,
      validate: {
        validator: (value) => Number.isInteger(value) && value > 0,
        message: 'Recommended semester must be a positive integer',
      },
    },
  },
  { _id: false }
);

const courseSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true, uppercase: true, unique: true },
    name: { type: String, required: true, trim: true },
    lectureHours: hoursField('Lecture hours'),
    tutorialHours: hoursField('Tutorial hours'),
    labHours: hoursField('Lab hours'),
    courseType: { type: String, required: true, trim: true },
    recommendedSemesters: {
      type: [recommendedSemesterSchema],
      required: true,
      validate: {
        validator: (entries) =>
          Array.isArray(entries) &&
          entries.length > 0 &&
          new Set(entries.map((entry) => String(entry.major))).size === entries.length,
        message: 'Select one recommended semester per unique major',
      },
    },
    offeringSeasons: {
      type: [{ type: String, enum: OFFERING_SEASONS }],
      default: undefined,
      validate: {
        validator: (seasons) =>
          seasons === undefined ||
          (Array.isArray(seasons) && seasons.length > 0 && new Set(seasons).size === seasons.length),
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

  const majors = (this.majors ?? []).map(String);
  const semesterMajors = (this.recommendedSemesters ?? []).map((entry) => String(entry.major));
  if (
    majors.length !== semesterMajors.length ||
    majors.some((major) => !semesterMajors.includes(major))
  ) {
    this.invalidate('recommendedSemesters', 'Provide one recommended semester for each course major');
  }
});

export default mongoose.model('Course', courseSchema);

import mongoose from 'mongoose';

const courseOfferingSchema = new mongoose.Schema(
  {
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
    publicationStatus: {
      type: String,
      trim: true,
    },
    groups: {
      type: Array,
      default: [],
    },
    instructors: {
      type: Array,
      default: [],
    },
  },
  { timestamps: true }
);

// Index for fast lookups by course
courseOfferingSchema.index({ course: 1 });

// Explicitly name the collection to match the existing database
export default mongoose.model('CourseOffering', courseOfferingSchema, 'courseofferings');

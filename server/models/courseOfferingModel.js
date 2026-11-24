import mongoose from 'mongoose';

// Retained for deferred scheduling modules; component groups are not stored here.
export const COMPONENT_TYPES = ['lecture', 'tutorial', 'lab'];
export const INSTRUCTOR_TYPES = Object.freeze(['Lecturer', 'TA Tutorial', 'TA Lab']);

const instructorSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  name: { type: String, trim: true, required: true },
  email: { type: String, trim: true, lowercase: true },
  instructorType: { type: String, enum: INSTRUCTOR_TYPES, required: true },
}, { _id: false, strict: 'throw' });

const offeringSchema = new mongoose.Schema({
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  term: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  instructors: {
    type: [instructorSchema],
    required: true,
    validate: { validator: (entries) => entries.length > 0, message: 'At least one instructor is required' },
  },
  electiveBlock: { type: Number, min: 1, validate: Number.isInteger },
  duplicationBatch: { type: mongoose.Schema.Types.ObjectId, ref: 'OfferingDuplication' },
  publicationStatus: { type: String, enum: ['draft', 'published'], default: 'draft', required: true },
}, { strict: 'throw', timestamps: false, versionKey: false });

offeringSchema.index({ course: 1, term: 1 }, { unique: true });

export default mongoose.model('CourseOffering', offeringSchema);

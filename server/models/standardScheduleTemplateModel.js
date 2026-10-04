import mongoose from 'mongoose';

const courseSelectionSchema = new mongoose.Schema({
  offeringId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  groupIds: {
    type: [mongoose.Schema.Types.ObjectId], default: [],
    validate: { validator: (ids) => new Set(ids.map(String)).size === ids.length, message: 'Selected groups must be unique' },
  },
}, { _id: false });

const templateSchema = new mongoose.Schema({
  term: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major', required: true, immutable: true },
  semester: { type: Number, min: 1, required: true, validate: Number.isInteger, immutable: true },
  studyGroupNumber: { type: Number, min: 1, required: true, validate: Number.isInteger, immutable: true },
  status: { type: String, enum: ['draft', 'published', 'archived'], default: 'draft' },
  courses: { type: [courseSelectionSchema], default: [] },
  // Derived from courses during validation; never provided by the client.
  offeringIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true });

templateSchema.index({ term: 1, major: 1, semester: 1, studyGroupNumber: 1 }, { unique: true });
templateSchema.index({ term: 1, offeringIds: 1, status: 1 });
templateSchema.pre('validate', function () {
  this.offeringIds = this.courses.map((entry) => entry.offeringId);
  if (new Set(this.offeringIds.map(String)).size !== this.offeringIds.length) {
    this.invalidate('courses', 'Each offering may be selected only once');
  }
  if (this.status === 'published' && (!this.courses.length || this.courses.some((entry) => !entry.groupIds.length))) {
    this.invalidate('courses', 'A published template must contain courses and selected groups');
  }
});

export default mongoose.model('StandardScheduleTemplate', templateSchema);

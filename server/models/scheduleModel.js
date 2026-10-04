import mongoose from 'mongoose';

const selectionSchema = new mongoose.Schema({
  offeringId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  groupIds: { type: [mongoose.Schema.Types.ObjectId], required: true,
    validate: (ids) => ids.length > 0 && new Set(ids.map(String)).size === ids.length },
}, { _id: false });

const scheduleSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  term: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  template: { type: mongoose.Schema.Types.ObjectId, ref: 'StandardScheduleTemplate', required: true },
  major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major', required: true },
  semester: { type: Number, required: true, min: 1, validate: Number.isInteger },
  studyGroupNumber: { type: Number, required: true, min: 1, validate: Number.isInteger },
  status: { type: String, enum: ['active', 'processed', 'archived'], default: 'processed' },
  courses: { type: [selectionSchema], required: true, validate: (courses) => courses.length > 0 },
  offeringIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true });

// One current record per student/term; reassignment updates this record in place.
scheduleSchema.index({ student: 1, term: 1 }, { unique: true });
scheduleSchema.index({ term: 1, offeringIds: 1, status: 1 });
scheduleSchema.index({ term: 1, template: 1, status: 1 });
scheduleSchema.pre('validate', function () {
  this.offeringIds = this.courses.map((course) => course.offeringId);
  if (new Set(this.offeringIds.map(String)).size !== this.offeringIds.length) {
    this.invalidate('courses', 'Each offering may be selected only once');
  }
});

export default mongoose.model('Schedule', scheduleSchema);

import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  semesterNumber: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  // An absent list means #63 has not saved. An explicit [] is a saved selection.
  mandatoryOfferingIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering' }], default: undefined },
  nonMandatoryOfferingIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering' }], default: undefined },
}, { strict: 'throw', timestamps: true, versionKey: false });

schema.index({ student: 1, academicTerm: 1 }, {
  unique: true, name: 'one_draft_schedule_per_student_term',
});

export default mongoose.model('DraftSchedule', schema, 'DraftSchedule');

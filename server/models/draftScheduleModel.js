import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  semesterNumber: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  bachelorProject: { type: Boolean, default: undefined },
  // An absent list means #63 has not saved. An explicit [] is a saved selection.
  mandatoryOfferingIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering' }], default: undefined },
  nonMandatoryOfferingIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering' }], default: undefined },
  // Absent values are read as DRAFT/0/[] so #62 stays a creation-only write.
  // PROCESSED is final (#81); reopening (#82) returns it to DRAFT.
  status: { type: String, enum: ['DRAFT', 'READY_FOR_STUDENT_REVIEW', 'PROCESSED'], default: undefined },
  revision: { type: Number, min: 0, validate: Number.isSafeInteger, default: undefined },
  selectedMeetings: { type: [new mongoose.Schema({
    slotId: { type: String, required: true, maxlength: 240 },
    offeringId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  }, { _id: false, strict: 'throw' })], default: undefined },
}, { strict: 'throw', timestamps: true, versionKey: false });

schema.index({ student: 1, academicTerm: 1 }, {
  unique: true, name: 'one_draft_schedule_per_student_term',
});
schema.index({ academicTerm: 1, 'selectedMeetings.slotId': 1 });

export default mongoose.model('DraftSchedule', schema, 'DraftSchedule');

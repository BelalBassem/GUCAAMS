import mongoose from 'mongoose';

// Slot-change requests (#40-48). An advising student asks to move one lecture, tutorial or lab
// of their review-ready schedule (#40). Viewing, withdrawal, staff lists and decisions (#41-48)
// build on these fields.
export const SLOT_CHANGE_STATUSES = Object.freeze(['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']);
export const COMPONENT_TYPES = Object.freeze(['LECTURE', 'TUTORIAL', 'LAB']);
export const NOTE_MAX_LENGTH = 500;

const meetingSchema = new mongoose.Schema({
  day: { type: String, required: true },
  slot: { type: Number, required: true },
  room: { type: String, default: null },
  weekPattern: { type: String, default: null },
}, { _id: false });

// A copy of a slot at the time it was read, so later schedule changes do not rewrite history.
const groupSnapshotSchema = new mongoose.Schema({
  groupId: { type: mongoose.Schema.Types.ObjectId, required: true },
  groupNumber: { type: Number, required: true },
  meetings: { type: [meetingSchema], default: [] },
}, { _id: false });

const individualSlotSchema = new mongoose.Schema({
  slotId: { type: String, required: true },
  sourceTemplateId: { type: mongoose.Schema.Types.ObjectId, required: true },
  sourceKind: { type: String, enum: ['LECTURE', 'TUTORIAL', 'ELECTIVE'], required: true },
  offeringId: { type: mongoose.Schema.Types.ObjectId, required: true },
  componentType: { type: String, enum: COMPONENT_TYPES, required: true },
  day: { type: String, required: true }, slot: { type: Number, required: true },
  weekPattern: { type: String, required: true }, startTime: String, endTime: String,
  room: String, roomLocation: { type: String, default: null }, instructor: { type: mongoose.Schema.Types.Mixed }, groupNumber: Number,
  tutorialNumber: { type: Number, default: null }, blockNumber: { type: Number, default: null },
}, { _id: false, strict: 'throw' });

// Filled by #48 when an Advisor or Coordinator decides.
const responseSchema = new mongoose.Schema({
  note: { type: String, trim: true, default: '' },
  decidedAt: { type: Date, required: true },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  replacementGroup: { type: groupSnapshotSchema, default: null },
  replacementSlots: { type: [individualSlotSchema], default: undefined },
}, { _id: false });

const slotChangeRequestSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
 
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  advisingSchedule: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true, immutable: true },
 
  courseCode: { type: String, required: true, trim: true, immutable: true },
  courseName: { type: String, required: true, trim: true, immutable: true },
  componentType: { type: String, enum: COMPONENT_TYPES, required: true, immutable: true },
  currentGroup: { type: groupSnapshotSchema, required() { return !this.currentSlots?.length; }, immutable: true },
  currentSlots: { type: [individualSlotSchema], default: undefined, immutable: true,
    validate: { validator: (slots) => slots == null || slots.length > 0, message: 'A slot snapshot must not be empty' } },
  note: { type: String, trim: true, maxlength: NOTE_MAX_LENGTH, default: '', immutable: true },
  status: { type: String, enum: SLOT_CHANGE_STATUSES, default: 'PENDING', required: true },
  submittedAt: { type: Date, required: true, immutable: true },
  withdrawnAt: { type: Date, default: null },
  response: { type: responseSchema, default: null },
}, { strict: 'throw', timestamps: true });

// One Pending request per student, term, course and component. Closed requests stay as history.
slotChangeRequestSchema.index({ student: 1, academicTerm: 1, course: 1, componentType: 1 }, {
  name: 'one_pending_slot_change_per_component', unique: true, partialFilterExpression: { status: 'PENDING' },
});
// Staff lists (#43): an Advisor's assigned students, newest or oldest first.
slotChangeRequestSchema.index({ advisor: 1, status: 1, submittedAt: 1 });
slotChangeRequestSchema.index({ student: 1, submittedAt: -1 });

slotChangeRequestSchema.pre('validate', function () {
  if (this.isNew && this.status !== 'PENDING') this.invalidate('status', 'A new slot-change request must be pending');
});

export default mongoose.model('SlotChangeRequest', slotChangeRequestSchema, 'SlotChangeRequests');

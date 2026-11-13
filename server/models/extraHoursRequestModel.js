import mongoose from 'mongoose';

export const EXTRA_HOURS_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'];

const integer = { type: Number, required: true, min: 1, validate: Number.isSafeInteger };
const line = new mongoose.Schema({
  courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  offeringId: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  code: { type: String, required: true }, name: { type: String, required: true },
  creditHours: integer, hours: integer, repeated: { type: Boolean, required: true },
  pricePerHour: { type: Number, enum: [800, 1000], required: true }, subtotal: integer,
}, { _id: false, strict: 'throw' });
const schema = new mongoose.Schema({
  draft: { type: mongoose.Schema.Types.ObjectId, ref: 'DraftSchedule', required: true, immutable: true },
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  semesterNumber: integer,
  courses: { type: [line], required: true, validate: { validator: (rows) => rows.length > 0 && new Set(rows.map((row) => String(row.courseId))).size === rows.length, message: 'Select distinct courses' } },
  totalHours: integer, totalCost: integer,
  note: { type: String, trim: true, maxlength: 1000, default: '' },
  status: { type: String, enum: EXTRA_HOURS_REQUEST_STATUSES, default: 'PENDING', required: true },
  graduatingWithinOneYear: { type: Boolean, default: false },
  responseNote: { type: String, trim: true, maxlength: 1000 },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, decidedAt: Date,
  withdrawnBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, withdrawnAt: Date,
  // Only the future trusted payment backend may write these fields. There is
  // deliberately no HTTP operation for staff to mark a request paid.
  isPaid: { type: Boolean, default: false, required: true }, paidAt: Date,
  paymentReference: { type: String, trim: true, default: null },
  // Mariam #91/#92: the approved hours are usable once paid (wallet or gateway) or deferred
  // to the next installment; a refund or cancellation (#102) sets this back to false.
  // isPaid keeps its literal meaning (money received), so a deferral activates with isPaid false.
  hoursActivated: { type: Boolean, default: false }, hoursActivatedAt: Date,
}, { strict: 'throw', timestamps: true });
schema.index({ student: 1, academicTerm: 1 }, { unique: true, name: 'one_pending_extra_hours_per_student_term', partialFilterExpression: { status: 'PENDING' } });
schema.index({ draft: 1, createdAt: -1 });
schema.index({ student: 1, academicTerm: 1, status: 1, isPaid: 1 });
export default mongoose.model('ExtraHoursRequest', schema, 'ExtraHoursRequest');

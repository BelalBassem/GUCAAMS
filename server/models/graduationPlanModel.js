import mongoose from 'mongoose';

export const GRADUATION_PLAN_STATUSES = ['DRAFT', 'SUBMITTED', 'ACCEPTED'];

// One course placed in one of the plan's terms, e.g. "Spring 2027"
const entrySchema = new mongoose.Schema({
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  term: { type: String, required: true, trim: true },
}, { _id: false });

// A Coordinator decision (#113). A rejected plan returns to DRAFT, so earlier decisions are kept here.
const reviewSchema = new mongoose.Schema({
  decision: { type: String, enum: ['ACCEPTED', 'REJECTED'], required: true },
  note: { type: String, trim: true, required: true, maxlength: 1000 },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  decidedAt: { type: Date, required: true },
}, { _id: false });

// #103-#114 - An advisor's plan for an advising student to finish the remaining courses within one year.
// A DRAFT is private to the advisor who created it (#106).
const schema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: GRADUATION_PLAN_STATUSES, default: 'DRAFT', required: true },
  // The plan's Spring, Summer Round 1, Summer Round 2 and Winter terms in calendar order (PLAN_SEASONS in
  // config/graduationPlanning.js), fixed when the plan is created
  terms: { type: [String], required: true, validate: { validator: (terms) => terms.length === 4, message: 'A plan has four terms' } },
  entries: { type: [entrySchema], default: [] },
  submittedAt: Date,
  reviews: { type: [reviewSchema], default: undefined },
}, { timestamps: true });

// One plan per student
schema.index({ student: 1 }, { unique: true });
schema.index({ status: 1, submittedAt: -1 });

export default mongoose.model('GraduationPlan', schema);

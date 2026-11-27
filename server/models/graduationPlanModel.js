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
// A DRAFT is private to its advisor (#106): the student's current advisor, so it moves with a reassignment (#14).
// `advisor` is who last worked on it, and for a submitted plan who submitted it (#110).
const schema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: GRADUATION_PLAN_STATUSES, default: 'DRAFT', required: true },
  // The plan's Spring, Summer Round 1, Summer Round 2 and Winter terms in calendar order (PLAN_SEASONS in
  // config/graduationPlanning.js), fixed when the plan is created
  terms: { type: [String], required: true, validate: { validator: (terms) => terms.length === 4, message: 'A plan has four terms' } },
  firstTermSemester: { type: Number, min: 1, validate: Number.isInteger, immutable: true },
  includedActiveTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', immutable: true },
  entries: { type: [entrySchema], default: [] },
  // #60 The Winter or Spring term of the plan in which the student takes the bachelor project, if any
  bachelorTerm: { type: String, trim: true, default: null },
  submittedAt: Date,
  reviews: { type: [reviewSchema], default: undefined },
}, { timestamps: true });

// At most one open (draft or submitted) plan per student. Accepted plans stay as history: if the student later
// fails a planned course, the advisor makes a new plan (TA clarification, 25 November 2026).
export const OPEN_PLAN_STATUSES = ['DRAFT', 'SUBMITTED'];
schema.index({ student: 1 }, { name: 'one_open_plan_per_student', unique: true,
  partialFilterExpression: { status: { $in: OPEN_PLAN_STATUSES } } });
schema.index({ student: 1, status: 1, updatedAt: -1 });
schema.index({ status: 1, submittedAt: -1 });

export default mongoose.model('GraduationPlan', schema);

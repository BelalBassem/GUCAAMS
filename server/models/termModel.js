import mongoose from 'mongoose';
import { deriveTermDetails, TERM_NAME_MESSAGE } from '../config/termDetails.js';

const termSchema = new mongoose.Schema(
  {
    name: {
      type: String, required: true, unique: true,
      validate: { validator: (name) => Boolean(deriveTermDetails(name)), message: TERM_NAME_MESSAGE },
    },
    termStart: { type: Date, required: true },
    termEnd: { type: Date, required: true },
    teachingStart: { type: Date, required: true },
    teachingEnd: { type: Date, required: true },
    advisingStart: { type: Date, required: true },
    advisingEnd: { type: Date, required: true },
    scheduleSwapStart: { type: Date, required: true },
    scheduleSwapEnd: { type: Date, required: true },
    isActive: { type: Boolean, default: false },
    isArchived: { type: Boolean, default: false },
    makeupAttemptNumber: { type: Number, enum: [1, 2] },
    makeupForTerms: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm' }], default: undefined },
  },
  { timestamps: true }
);

termSchema.index({ isActive: 1 }, {
  name: 'single_active_term',
  unique: true,
  partialFilterExpression: { isActive: true },
});

termSchema.pre('validate', function () {
  if (Boolean(this.makeupAttemptNumber) !== Boolean(this.makeupForTerms?.length)) {
    this.invalidate('makeupForTerms', 'Makeup attempt and originating terms must be supplied together');
  }
  if (this.makeupForTerms?.some((id) => String(id) === String(this._id))
    || new Set((this.makeupForTerms ?? []).map(String)).size !== (this.makeupForTerms ?? []).length) {
    this.invalidate('makeupForTerms', 'Makeup origins must be unique and cannot reference this term');
  }
  const windows = [
    ['termStart', 'termEnd', 'Term'],
    ['teachingStart', 'teachingEnd', 'Teaching'],
    ['advisingStart', 'advisingEnd', 'Advising'],
    ['scheduleSwapStart', 'scheduleSwapEnd', 'Schedule swap'],
  ];

  for (const [startField, endField, label] of windows) {
    if (this[startField] && this[endField] && this[startField] > this[endField]) {
      this.invalidate(endField, `${label} end must be on or after its start`);
    }
  }

  for (const [startField, endField] of windows.slice(1)) {
    for (const field of [startField, endField]) {
      if (this[field] && this.termStart && this.termEnd
        && (this[field] < this.termStart || this[field] > this.termEnd)) {
        this.invalidate(field, `${field} must be within termStart and termEnd (inclusive)`);
      }
    }
  }
  if (this.isArchived && this.isActive) {
    this.invalidate('isActive', 'An archived term cannot be active');
  }
});

export default mongoose.model('AcademicTerm', termSchema);

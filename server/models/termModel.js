import mongoose from 'mongoose';

const termSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, unique: true },
    registrationStart: { type: Date, required: true },
    registrationEnd: { type: Date, required: true },
    advisingStart: { type: Date, required: true },
    advisingEnd: { type: Date, required: true },
    scheduleSwapStart: { type: Date, required: true },
    scheduleSwapEnd: { type: Date, required: true },
    isArchived: { type: Boolean, default: false },
  },
  { timestamps: true }
);

termSchema.pre('validate', function () {
  const windows = [
    ['registrationStart', 'registrationEnd', 'Registration'],
    ['advisingStart', 'advisingEnd', 'Advising'],
    ['scheduleSwapStart', 'scheduleSwapEnd', 'Schedule swap'],
  ];

  for (const [startField, endField, label] of windows) {
    if (this[startField] && this[endField] && this[startField] > this[endField]) {
      this.invalidate(endField, `${label} end must be on or after its start`);
    }
  }
});

export default mongoose.model('AcademicTerm', termSchema);

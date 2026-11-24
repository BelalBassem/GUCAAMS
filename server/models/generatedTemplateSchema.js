import mongoose from 'mongoose';
import { DAY_FIELDS, CAPACITIES, flattenTemplate } from '../config/generatedTimetable.js';
import { INSTRUCTOR_TYPES } from './courseOfferingModel.js';

const instructor = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  name: { type: String, required: true, trim: true },
  email: { type: String, trim: true, lowercase: true, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  instructorType: { type: String, enum: INSTRUCTOR_TYPES, required: true },
}, { _id: false, strict: 'throw' });
const meeting = new mongoose.Schema({
  courseOffering: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  componentType: { type: String, enum: ['LECTURE', 'TUTORIAL', 'LAB'], required: true },
  instructor: { type: instructor, required: true },
  room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
}, { _id: false, strict: 'throw' });
const slot = new mongoose.Schema({
  everyWeek: { type: meeting, default: null },
  oddWeeks: { type: meeting, default: null },
  evenWeeks: { type: meeting, default: null },
}, { _id: false, strict: 'throw' });
const positiveInteger = { type: Number, min: 1, required: true, validate: Number.isInteger };

export function generatedTemplateSchema(tutorial = false) {
  const schema = new mongoose.Schema({
    academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
    major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major', required: true, immutable: true },
    semesterNumber: { ...positiveInteger, immutable: true },
    groupNumber: { ...positiveInteger, immutable: true },
    ...(tutorial ? { tutorialNumber: { ...positiveInteger, immutable: true } } : {}),
    plannedStudentCount: { ...positiveInteger, min: 0, max: tutorial ? CAPACITIES.TUTORIAL : CAPACITIES.LECTURE, immutable: true },
    publicationStatus: { type: String, enum: ['draft', 'published'], default: 'draft', required: true },
    generationPolicy: { type: new mongoose.Schema({
      version: { type: Number, enum: [1], required: true },
      targetDaysOff: { type: Number, enum: [0, 1, 2], required: true },
      searchLimited: { type: Boolean, default: false },
      // Reserved target days, rather than every day without a core meeting.
      // Legacy tutorial arrays are interpreted by reservedCoreDaysOff on reads.
      offDays: { type: [{ type: String, enum: DAY_FIELDS }], required: true,
        validate: { validator: (days) => new Set(days).size === days.length, message: 'Off days must be unique' } },
    }, { _id: false, strict: 'throw' }), default: undefined },
    ...Object.fromEntries(DAY_FIELDS.map((day) => [day, { type: [slot], required: true, default: undefined,
      validate: { validator: (slots) => slots.length === 5 && slots.every(Boolean), message: 'Each day must contain exactly five non-null slots' } }])),
    // Derived, indexed reference protection. Never accepted from API payloads.
    offeringIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering' }], default: [] },
  }, { strict: 'throw', timestamps: true, optimisticConcurrency: true });
  schema.index({ academicTerm: 1, major: 1, semesterNumber: 1, groupNumber: 1,
    ...(tutorial ? { tutorialNumber: 1 } : {}) }, { unique: true });
  schema.index({ academicTerm: 1, offeringIds: 1 });
  schema.pre('validate', function () {
    const entries = flattenTemplate(this);
    this.offeringIds = [...new Set([...(this.offeringIds ?? []).map(String), ...entries.map((entry) => String(entry.courseOffering))])];
    const allowedComponents = tutorial ? ['TUTORIAL', 'LAB'] : ['LECTURE'];
    for (const entry of entries) if (!allowedComponents.includes(entry.componentType)) {
      this.invalidate(entry.day, 'Meeting component must match its template');
    }
    for (const day of DAY_FIELDS) if ((this[day] ?? []).some((cell) => cell && cell.everyWeek && (cell.oddWeeks || cell.evenWeeks))) {
      this.invalidate(day, 'Weekly and alternating meetings cannot share a slot');
    }
  });
  return schema;
}

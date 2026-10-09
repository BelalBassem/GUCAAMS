import mongoose from 'mongoose';
import { DAY_FIELDS } from '../config/generatedTimetable.js';

const positive = { type: Number, min: 1, required: true, validate: Number.isInteger };
const position = new mongoose.Schema({ day: { type: String, enum: DAY_FIELDS, required: true },
  slot: { ...positive, max: 5 } }, { _id: false, strict: 'throw' });
const component = new mongoose.Schema({ room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
  instructorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true } }, { _id: false, strict: 'throw' });
const option = new mongoose.Schema({ courseOffering: { type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering', required: true },
  lecture: { type: component, required: true }, tutorial: { type: component, required: true } }, { _id: false, strict: 'throw' });
const block = new mongoose.Schema({ blockNumber: positive, lecture: { type: position, required: true },
  tutorial: { type: position, required: true }, options: { type: [option], required: true,
    validate: { validator: (rows) => rows.length > 0, message: 'Each elective block needs at least one option' } } }, { _id: false, strict: 'throw' });
const schema = new mongoose.Schema({
  academicTerm: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true, immutable: true },
  major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major', required: true, immutable: true },
  semesterNumber: { ...positive, min: 9, immutable: true }, groupNumber: { ...positive, immutable: true },
  tutorialNumber: { ...positive, immutable: true }, publicationStatus: { type: String, enum: ['draft', 'published'], default: 'draft' },
  blocks: { type: [block], required: true, validate: { validator: (rows) => rows.length > 0
    && new Set(rows.map((row) => row.blockNumber)).size === rows.length, message: 'Elective blocks must be nonempty and unique' } },
  offeringIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CourseOffering' }],
}, { strict: 'throw', timestamps: true, optimisticConcurrency: true });
schema.index({ academicTerm: 1, major: 1, semesterNumber: 1, groupNumber: 1, tutorialNumber: 1 }, { unique: true });
schema.index({ academicTerm: 1, offeringIds: 1 });
schema.pre('validate', function () { this.offeringIds = [...new Set(this.blocks.flatMap((row) => row.options.map((entry) => String(entry.courseOffering))))]; });
export default mongoose.model('ElectiveSchedule', schema, 'ElectivesSchedules');

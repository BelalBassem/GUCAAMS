import mongoose from 'mongoose';
import { TEACHING_DAYS, WEEK_PATTERNS, meetingsOverlap, groupInstructorRosterIssues } from '../config/teachingTimetable.js';

export const COMPONENT_TYPES = ['lecture', 'tutorial', 'lab'];
export const DAYS = TEACHING_DAYS;
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function timeInMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

const meetingSchema = new mongoose.Schema({
  day: { type: String, enum: DAYS, required: true },
  slot: { type: Number, min: 1, max: 5, validate: Number.isInteger },
  weekPattern: { type: String, enum: WEEK_PATTERNS, default: 'EVERY_WEEK' },
  // Read-only legacy fields. New API writes use slot; responses derive times.
  startTime: { type: String },
  endTime: { type: String },
  room: { type: String, trim: true, required: true },
});

meetingSchema.pre('validate', function () {
  if (this.isNew && !Number.isInteger(this.slot)) this.invalidate('slot', 'A meeting needs a slot number from 1 to 5');
});

const instructorSchema = new mongoose.Schema({
  name: { type: String, trim: true, required: true },
  email: { type: String, trim: true, lowercase: true },
}, { _id: false });

const groupSchema = new mongoose.Schema({
  type: { type: String, enum: COMPONENT_TYPES, required: true },
  groupNumber: { type: Number, min: 1, required: true, validate: Number.isInteger },
  maximumCapacity: { type: Number, min: 1, required: true, validate: Number.isInteger },
  assignedStudentCount: { type: Number, min: 0, default: 0, validate: Number.isInteger },
  instructors: {
    type: [instructorSchema], default: [],
    validate: { validator: function (entries) {
      const offering = this.ownerDocument();
      return offering.publicationStatus === 'draft' || (entries.length > 0 && !groupInstructorRosterIssues(this, offering.instructors).length);
    }, message: 'A published group needs instructors from the offering staff roster' },
  },
  meetings: {
    type: [meetingSchema],
    required: true,
    validate: {
      validator: function (meetings) { return this.ownerDocument().publicationStatus === 'draft' || meetings.length > 0; },
      message: 'A published group needs at least one meeting',
    },
  },
});

groupSchema.pre('validate', function () {
  if (this.assignedStudentCount > this.maximumCapacity) {
    this.invalidate('assignedStudentCount', 'Assigned students cannot exceed capacity');
  }
  for (let i = 0; i < this.meetings.length; i += 1) for (let j = i + 1; j < this.meetings.length; j += 1) {
    if (meetingsOverlap(this.meetings[i], this.meetings[j])) this.invalidate('meetings', 'Meetings in the same group cannot overlap in an occurring week');
  }
});

const offeringSchema = new mongoose.Schema({
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  term: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  instructors: {
    type: [instructorSchema],
    required: true,
    validate: { validator: (entries) => entries.length > 0, message: 'At least one instructor is required' },
  },
  eligibleGroups: {
    type: [new mongoose.Schema({
      major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major', required: true },
      semester: { type: Number, min: 1, required: true, validate: Number.isInteger },
    }, { _id: false })],
    required: true,
    validate: { validator: (entries) => entries.length > 0, message: 'At least one eligible major/semester pair is required' },
  },
  publicationStatus: { type: String, enum: ['draft', 'published'], default: 'draft' },
  groups: {
    type: [groupSchema],
    required: true,
    validate: {
      validator: function (groups) { return this.publicationStatus === 'draft' || groups.length > 0; },
      message: 'A published offering needs at least one component group',
    },
  },
}, { timestamps: true, optimisticConcurrency: true });

offeringSchema.index({ course: 1, term: 1 }, { unique: true });
offeringSchema.pre('validate', function () {
  const groupKeys = this.groups.map((group) => `${group.type}:${group.groupNumber}`);
  if (new Set(groupKeys).size !== groupKeys.length) {
    this.invalidate('groups', 'Group numbers must be unique within each component type');
  }
  const eligibleKeys = this.eligibleGroups.map((entry) => `${entry.major}:${entry.semester}`);
  if (new Set(eligibleKeys).size !== eligibleKeys.length) {
    this.invalidate('eligibleGroups', 'Eligible major/semester pairs must be unique');
  }
});

export default mongoose.model('CourseOffering', offeringSchema);

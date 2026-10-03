import mongoose from 'mongoose';

export const COMPONENT_TYPES = ['lecture', 'tutorial', 'lab'];
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export function timeInMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

const meetingSchema = new mongoose.Schema({
  day: { type: String, enum: DAYS, required: true },
  startTime: { type: String, match: TIME_PATTERN, required: true },
  endTime: { type: String, match: TIME_PATTERN, required: true },
  room: { type: String, trim: true, required: true },
});

meetingSchema.pre('validate', function () {
  if (TIME_PATTERN.test(this.startTime) && TIME_PATTERN.test(this.endTime) &&
      timeInMinutes(this.startTime) >= timeInMinutes(this.endTime)) {
    this.invalidate('endTime', 'Meeting end must be after its start');
  }
});

const groupSchema = new mongoose.Schema({
  type: { type: String, enum: COMPONENT_TYPES, required: true },
  groupNumber: { type: Number, min: 1, required: true, validate: Number.isInteger },
  maximumCapacity: { type: Number, min: 1, required: true, validate: Number.isInteger },
  assignedStudentCount: { type: Number, min: 0, default: 0, validate: Number.isInteger },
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
  const meetings = this.meetings
    .filter((meeting) => DAYS.includes(meeting.day) && TIME_PATTERN.test(meeting.startTime) && TIME_PATTERN.test(meeting.endTime))
    .sort((a, b) => a.day.localeCompare(b.day) || a.startTime.localeCompare(b.startTime));
  for (let i = 1; i < meetings.length; i += 1) {
    const previous = meetings[i - 1];
    const current = meetings[i];
    if (previous.day === current.day && current.startTime < previous.endTime) {
      this.invalidate('meetings', 'Meetings in the same group cannot overlap');
      break;
    }
  }
});

const offeringSchema = new mongoose.Schema({
  course: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
  term: { type: mongoose.Schema.Types.ObjectId, ref: 'AcademicTerm', required: true },
  instructors: {
    type: [new mongoose.Schema({
      name: { type: String, trim: true, required: true },
      email: { type: String, trim: true, lowercase: true },
    }, { _id: false })],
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

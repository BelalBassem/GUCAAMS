import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { TEACHING_ROLES, teachingMajorCode } from '../config/teachingMajors.js';
import { ACADEMIC_STANDINGS, academicStandingForGpa } from '../config/studentGpa.js';

// 'staff' is an ordinary staff member. A Coordinator adds a staff member to the advising system,
// which makes their role 'advisor', and removing them makes it 'staff' again (#11, #12).
export const ROLES = ['normal_student', 'advising_student', 'staff', 'advisor', 'coordinator', 'administrator'];
export const STUDENT_ROLES = ['normal_student', 'advising_student'];

export const STAFF_EMAIL_DOMAIN = '@guc.edu.eg';
export const STUDENT_EMAIL_DOMAIN = '@student.guc.edu.eg';

export const ADVISOR_END_REASONS = ['reassigned', 'advisor_removed', 'unassigned'];

// Standing reasons are calculated by the backend; manual transfer/undeclared reasons are retained.
export const ADVISING_REASONS = ['PROBATION', 'FAILED_COURSES', 'SPRING_INTAKE', 'PREREQUISITE_BLOCKED', 'ADVANCED_COURSES', 'UNATTENDED_COURSES', 'UNDECLARED_MAJOR', 'TRANSFER'];
export const PENDING_REQUEST_TYPES = ['SLOT_CHANGE', 'MANDATORY_COURSE_REMOVAL', 'EXTRA_HOURS', 'EXIT_EXAM', 'NONE'];

const isUnique = (values) => values === undefined || new Set(values).size === values.length;

// One entry per advisor an advising student has had (#14); endedAt is null for the current one
const advisorHistoryEntrySchema = new mongoose.Schema(
  {
    advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Legacy assignments can be removed without inventing their original date
    // or assigner. New assignments still require both fields.
    assignedAt: { type: Date, required() { return this.endReason !== 'unassigned'; } },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required() { return this.endReason !== 'unassigned'; } },
    endedAt: { type: Date, default: null, required() { return this.endReason === 'unassigned'; } },
    endedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required() { return this.endReason === 'unassigned'; } },
    endReason: { type: String, enum: ADVISOR_END_REASONS },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      validate: {
        // Students must use @student.guc.edu.eg, staff must use @guc.edu.eg
        validator: function (email) {
          const domain = STUDENT_ROLES.includes(this.role) ? STUDENT_EMAIL_DOMAIN : STAFF_EMAIL_DOMAIN;
          return email.endsWith(domain);
        },
        message: 'Email domain does not match the user role',
      },
    },
    password: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true },
    isActive: { type: Boolean, default: true },
    // Student-only fields (#4); student type comes from the role
    studentId: {
      type: String,
      trim: true,
      unique: true,
      sparse: true,
      match: [/^\d{2}-\d{4,5}$/, 'Student ID must look like 61-2436 or 64-12345'],
    },
    major: { type: mongoose.Schema.Types.ObjectId, ref: 'Major' },
    teachingMajor: { type: mongoose.Schema.Types.ObjectId, ref: 'Major' },
    currentSemester: { type: Number, min: 1 },
    // Trusted graduation-plan integration will maintain this later. Never
    // infer it from semester number or accept it in an extra-hours request.
    graduatingWithinOneYear: { type: Boolean, default: false },
    academicStanding: { type: String, trim: true, enum: Object.values(ACADEMIC_STANDINGS) },
    // Derived from completed graded AcademicRecords; never accepted from profile input.
    gpa: { type: Number, min: 0.7, max: 5 },
    // Current advisor, set by advisor assignment (#14); only applies to advising students
    assignedAdvisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    advisorHistory: { type: [advisorHistoryEntrySchema], default: undefined },
    // Only apply to advising students (#52)
    advisingReasons: {
      type: [{ type: String, enum: ADVISING_REASONS }],
      default: undefined,
      validate: { validator: isUnique, message: 'Advising reasons must be unique' },
    },
    advisingEvidence: { type: [mongoose.Schema.Types.Mixed], default: undefined },
    academicSeedSnapshots: { type: [mongoose.Schema.Types.Mixed], default: undefined, select: false },
    standingConfigurationIssues: { type: [String], default: undefined },
    classificationHistory: { type: [{ _id: false, at: Date, trigger: String,
      previousRole: String, role: String, previousReasons: [String], reasons: [String] }], default: undefined },
    pendingRequestTypes: {
      type: [{ type: String, enum: PENDING_REQUEST_TYPES }],
      default: undefined,
      validate: [
        { validator: isUnique, message: 'Pending request types must be unique' },
        {
          validator: (types) => types === undefined || !types.includes('NONE') || types.length === 1,
          message: 'NONE cannot be combined with another pending request type',
        },
      ],
    },
    scheduleStatus: { type: String, trim: true },
    // Bumped on logout and password reset; tokens carrying an older version are rejected
    tokenVersion: { type: Number, default: 0, select: false },
    // Password-reset OTP (#2): stored hashed, hidden from queries by default
    resetOtpHash: { type: String, select: false },
    resetOtpExpiresAt: { type: Date, select: false },
    resetOtpAttempts: { type: Number, default: 0, select: false },
    resetOtpRequestedAt: { type: Date, select: false },
  },
  { timestamps: true }
);

// Used when an advisor is removed and when filtering students by advisor
userSchema.index({ assignedAdvisor: 1 });

// Initialize new students and keep document saves consistent with GPA changes.
// Do not use hydration defaults: a legacy missing value must remain visible to backfill.
userSchema.pre('validate', function () {
  if (!STUDENT_ROLES.includes(this.role) || !(this.isNew || this.isModified('gpa') || this.isModified('role'))) return;
  try { this.academicStanding = academicStandingForGpa(this.gpa); }
  catch (error) { this.invalidate('gpa', error.message); }
});

// Legacy accounts may lack this until seed:users is run. Validate new values
// without making unrelated account/password updates depend on a backfill.
userSchema.pre('validate', async function () {
  if (!this.teachingMajor || (!this.isModified('teachingMajor') && !this.isModified('role'))) return;
  if (!TEACHING_ROLES.includes(this.role)) {
    this.invalidate('teachingMajor', 'Only staff, advisors and coordinators can have a teaching major');
    return;
  }
  // Read only: do not register a Major model or create its collection/indexes.
  const major = await this.constructor.db.collection('majors').findOne(
    { _id: this.teachingMajor }, { projection: { name: 1 } },
  );
  if (!teachingMajorCode(major)) this.invalidate('teachingMajor', 'Teaching major must reference an existing CSEN or DMET major');
});

// The assigned advisor only belongs to advising students. Checked only when it changes, so saves elsewhere
// (e.g. password reset) never fail because of existing data.
userSchema.pre('validate', function () {
  const advisingChanged =
    (this.isModified('assignedAdvisor') && this.assignedAdvisor) ||
    (this.isModified('advisorHistory') && this.advisorHistory?.length);
  if (advisingChanged && this.role !== 'advising_student') {
    this.invalidate('assignedAdvisor', 'Only advising students can be assigned an advisor');
  }
  for (const path of ['advisingReasons', 'pendingRequestTypes']) {
    if (this.isModified(path) && this[path]?.length && this.role !== 'advising_student') {
      this.invalidate(path, `Only advising students can have ${path}`);
    }
  }
});

// Update-pipeline expression for advisorHistory with the current (open) entry closed. Used with
// User.collection updates so the history and assignedAdvisor change in one atomic write.
export function closedAdvisorHistory(endedAt, endedBy, endReason) {
  return {
    $map: {
      input: { $ifNull: ['$advisorHistory', []] },
      as: 'entry',
      in: {
        $cond: [
          { $not: ['$$entry.endedAt'] },
          { $mergeObjects: ['$$entry', { endedAt, endedBy, endReason }] },
          '$$entry',
        ],
      },
    },
  };
}

// Hash the password whenever it is set or changed
userSchema.pre('save', async function () {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 10);
});

userSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.password);
};

// resetOtpRequestedAt is kept so the resend cooldown still applies after a code is cleared
userSchema.methods.clearResetOtp = function () {
  this.resetOtpHash = undefined;
  this.resetOtpExpiresAt = undefined;
  this.resetOtpAttempts = 0;
};

export default mongoose.model('User', userSchema);

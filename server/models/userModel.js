import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

export const ROLES = ['normal_student', 'advising_student', 'advisor', 'coordinator', 'administrator'];
export const STUDENT_ROLES = ['normal_student', 'advising_student'];

export const STAFF_EMAIL_DOMAIN = '@guc.edu.eg';
export const STUDENT_EMAIL_DOMAIN = '@student.guc.edu.eg';

export const ADVISOR_END_REASONS = ['reassigned', 'advisor_removed'];

// Stored categories used by the #52 filters. Sprint 1 has no workflow that sets them; they hold
// recorded values (see seedAdvisingFilterData.js) until the Sprint 2 requirements produce them.
export const ADVISING_REASONS = ['PROBATION', 'FAILED_COURSES', 'UNATTENDED_COURSES', 'UNDECLARED_MAJOR', 'TRANSFER'];
export const PENDING_REQUEST_TYPES = ['SLOT_CHANGE', 'MANDATORY_COURSE_REMOVAL', 'EXTRA_HOURS', 'EXIT_EXAM', 'NONE'];

const isUnique = (values) => values === undefined || new Set(values).size === values.length;

// Advisor participation in the advising system (#11, #12). Separate from isActive, which is the
// whole account (#10): a removed advisor can still log in but is no longer an advising-system member.
const advisingMembershipSchema = new mongoose.Schema(
  {
    isMember: { type: Boolean, required: true },
    addedAt: { type: Date },
    removedAt: { type: Date },
  },
  { _id: false }
);

// One entry per advisor an advising student has had (#14); endedAt is null for the current one
const advisorHistoryEntrySchema = new mongoose.Schema(
  {
    advisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    assignedAt: { type: Date, required: true },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    endedAt: { type: Date, default: null },
    endedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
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
    currentSemester: { type: Number, min: 1 },
    academicStanding: { type: String, trim: true },
    // Only applies to advisors; missing means not an advising-system member
    advisingMembership: { type: advisingMembershipSchema, default: undefined },
    // Current advisor, set by advisor assignment (#14); only applies to advising students
    assignedAdvisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    advisorHistory: { type: [advisorHistoryEntrySchema], default: undefined },
    // Only apply to advising students (#52)
    advisingReasons: {
      type: [{ type: String, enum: ADVISING_REASONS }],
      default: undefined,
      validate: { validator: isUnique, message: 'Advising reasons must be unique' },
    },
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

// Advising fields only belong to their roles. Checked only when they change, so saves elsewhere
// (e.g. password reset) never fail because of existing data.
userSchema.pre('validate', function () {
  if (this.isModified('advisingMembership') && this.advisingMembership && this.role !== 'advisor') {
    this.invalidate('advisingMembership', 'Only advisors can be advising-system members');
  }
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

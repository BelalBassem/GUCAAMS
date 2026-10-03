import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

export const ROLES = ['normal_student', 'advising_student', 'advisor', 'coordinator', 'administrator'];
export const STUDENT_ROLES = ['normal_student', 'advising_student'];

export const STAFF_EMAIL_DOMAIN = '@guc.edu.eg';
export const STUDENT_EMAIL_DOMAIN = '@student.guc.edu.eg';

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
    major: { type: String, trim: true },
    currentSemester: { type: Number, min: 1 },
    academicStanding: { type: String, trim: true },
    // Set by advisor assignment (#14, Menna); only applies to advising students
    assignedAdvisor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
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

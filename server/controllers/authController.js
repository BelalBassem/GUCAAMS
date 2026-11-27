import crypto from 'crypto';
import Joi from 'joi';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import User, { STAFF_EMAIL_DOMAIN, STUDENT_EMAIL_DOMAIN } from '../models/userModel.js';
import { sendMail } from '../config/mailer.js';
import { notifyAdvisingDeadlineOnLogin } from './advisingReminderService.js';

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

const gucEmail = Joi.string()
  .trim()
  .lowercase()
  .email()
  .required()
  .custom((value, helpers) => {
    if (value.endsWith(STAFF_EMAIL_DOMAIN) || value.endsWith(STUDENT_EMAIL_DOMAIN)) return value;
    return helpers.message('Email must be a GUC email');
  });

const loginSchema = Joi.object({
  email: gucEmail,
  password: Joi.string().required(),
});

const forgotPasswordSchema = Joi.object({
  email: gucEmail,
});

const resetPasswordSchema = Joi.object({
  email: gucEmail,
  otp: Joi.string()
    .pattern(/^\d{6}$/)
    .required()
    .messages({ 'string.pattern.base': 'OTP must be a 6-digit code' }),
  newPassword: Joi.string().min(8).required(),
});

function signToken(user) {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  return jwt.sign({ sub: user._id.toString(), role: user.role, ver: user.tokenVersion }, secret, {
    expiresIn: process.env.JWT_EXPIRES_IN || '1d',
  });
}

// #1 - Log in using GUC email and password
export async function login(req, res) {
  const { error, value } = loginSchema.validate(req.body);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  const user = await User.findOne({ email: value.email }).select('+password +tokenVersion');
  // Same message for unknown email and wrong password to avoid revealing which accounts exist
  if (!user || !(await user.comparePassword(value.password))) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  if (!user.isActive) {
    return res.status(403).json({ error: 'Account is deactivated' });
  }

  const token = signToken(user);
  await notifyAdvisingDeadlineOnLogin(user);
  res.json({
    token,
    user: {
      id: user._id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
    },
  });
}

// #3 - Log out: bumping tokenVersion invalidates every token issued before now, on all devices
export async function logout(req, res) {
  await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
  res.json({ message: 'Logged out successfully' });
}

// #2 - Request a password-reset OTP sent to the GUC email
export async function forgotPassword(req, res) {
  const { error, value } = forgotPasswordSchema.validate(req.body);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  // Same response in every case to avoid revealing which accounts exist
  const genericResponse = { message: 'If an active account exists for this email, a reset code has been sent' };

  const user = await User.findOne({ email: value.email }).select('+resetOtpRequestedAt');
  if (!user || !user.isActive) {
    return res.json(genericResponse);
  }

  const now = Date.now();
  if (user.resetOtpRequestedAt && now - user.resetOtpRequestedAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
    return res.json(genericResponse);
  }

  const otp = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  user.resetOtpHash = await bcrypt.hash(otp, 10);
  user.resetOtpExpiresAt = new Date(now + OTP_TTL_MS);
  user.resetOtpAttempts = 0;
  user.resetOtpRequestedAt = new Date(now);
  await user.save();

  try {
    await sendMail({
      to: user.email,
      subject: 'ACL Advising System - Password reset code',
      text: `Your password reset code is ${otp}. It expires in ${OTP_TTL_MS / 60000} minutes. If you did not request this, you can ignore this email.`,
    });
  } catch (err) {
    // Don't leave a code the user never received, and let them retry immediately
    user.clearResetOtp();
    user.resetOtpRequestedAt = undefined;
    await user.save();
    throw err;
  }

  res.json(genericResponse);
}

// #2 - Reset the password using the OTP
export async function resetPassword(req, res) {
  const { error, value } = resetPasswordSchema.validate(req.body);
  if (error) {
    return res.status(400).json({ error: error.details[0].message });
  }

  const invalid = { error: 'Invalid or expired reset code' };

  const user = await User.findOne({ email: value.email }).select(
    '+password +resetOtpHash +resetOtpExpiresAt +resetOtpAttempts +resetOtpRequestedAt +tokenVersion'
  );
  if (!user || !user.isActive || !user.resetOtpHash) {
    return res.status(400).json(invalid);
  }

  if (user.resetOtpExpiresAt.getTime() < Date.now()) {
    user.clearResetOtp();
    await user.save();
    return res.status(400).json(invalid);
  }

  if (!(await bcrypt.compare(value.otp, user.resetOtpHash))) {
    user.resetOtpAttempts += 1;
    if (user.resetOtpAttempts >= OTP_MAX_ATTEMPTS) {
      user.clearResetOtp();
    }
    await user.save();
    return res.status(400).json(invalid);
  }

  user.password = value.newPassword;
  user.clearResetOtp();
  // Sign out all existing sessions
  user.tokenVersion += 1;
  await user.save();

  res.json({ message: 'Password has been reset successfully' });
}

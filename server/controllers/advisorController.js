import Joi from 'joi';
import User, { STAFF_EMAIL_DOMAIN, closedAdvisorHistory } from '../models/userModel.js';
import { sendMail } from '../config/mailer.js';

const emailSchema = Joi.object({
  email: Joi.string()
    .trim()
    .lowercase()
    .email()
    .required()
    .custom((value, helpers) => {
      if (value.endsWith(STAFF_EMAIL_DOMAIN)) return value;
      return helpers.message(`Email must be a GUC staff email ending in ${STAFF_EMAIL_DOMAIN}`);
    }),
});

// Staff members who can be in the advising system: 'staff' (not an advisor now) or 'advisor' (an advisor now)
const ADVISING_STAFF_ROLES = ['staff', 'advisor'];

function serializeAdvisor(user) {
  return {
    id: user._id,
    fullName: user.fullName,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
  };
}

// Finds an existing staff member by email; responds and returns null when there is none
async function findStaffByEmail(email, res) {
  const user = await User.findOne({ email });
  if (!user) {
    res.status(404).json({ error: 'No user exists with this email' });
    return null;
  }
  if (!ADVISING_STAFF_ROLES.includes(user.role)) {
    res.status(400).json({ error: 'This user is not a staff member' });
    return null;
  }
  return user;
}

// #13 - Tell the staff member they were added to or removed from the advising system. The change has
// already been saved, so a failed email is reported to the caller instead of undoing it.
async function sendMembershipEmail(advisor, added) {
  const subject = added
    ? 'ACL Advising System - You have been added as an advisor'
    : 'ACL Advising System - You have been removed as an advisor';
  const text = added
    ? `Dear ${advisor.fullName},\n\nYou have been added to the ACL advising system as an advisor. You can now log in with your GUC email to advise students.`
    : `Dear ${advisor.fullName},\n\nYou have been removed from the ACL advising system and can no longer advise students. Your previous advising actions remain in the system's history.`;

  try {
    await sendMail({ to: advisor.email, subject, text });
    return true;
  } catch (error) {
    console.error(`Advisor membership email to ${advisor.email} failed:`, error.message);
    return false;
  }
}

// Takes an advisor out of the advising system: their role becomes 'staff' again (the user is never
// deleted) and their current students become unassigned, closing each open advisorHistory entry.
// Used by #12, and meant for account deactivation (#10) as well. Returns null when the user is not an
// advisor, otherwise { advisor, unassignedStudents }.
export async function endAdvising(advisorId, endedBy) {
  const endedAt = new Date();
  // The role changes first, so no new student can be assigned to them while the rest runs
  const advisor = await User.findOneAndUpdate(
    { _id: advisorId, role: 'advisor' },
    { $set: { role: 'staff' } },
    { returnDocument: 'after' }
  );
  if (!advisor) return null;

  const students = await User.find({ assignedAdvisor: advisor._id })
    .select('fullName email studentId')
    .sort({ fullName: 1 });
  // Each student's pointer and history change together
  await User.collection.updateMany({ assignedAdvisor: advisor._id }, [
    {
      $set: {
        advisorHistory: closedAdvisorHistory(endedAt, endedBy, 'advisor_removed'),
        updatedAt: endedAt,
      },
    },
    { $unset: 'assignedAdvisor' },
  ]);

  return {
    advisor,
    unassignedStudents: students.map((student) => ({
      id: student._id,
      fullName: student.fullName,
      email: student.email,
      studentId: student.studentId ?? null,
    })),
  };
}

// Staff members currently in the advising system (e.g. to choose one when assigning a student)
export async function listAdvisors(req, res, next) {
  try {
    const advisors = await User.find({ role: 'advisor' }).sort({ fullName: 1 });
    return res.json({ advisors: advisors.map(serializeAdvisor) });
  } catch (error) {
    return next(error);
  }
}

// #11 - Look up a staff member by GUC email so their full name can be shown before adding them
export async function lookupAdvisor(req, res, next) {
  const { error, value } = emailSchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const staff = await findStaffByEmail(value.email, res);
    if (!staff) return;
    return res.json({ advisor: serializeAdvisor(staff) });
  } catch (lookupError) {
    return next(lookupError);
  }
}

// #11 - Add an existing staff member to the advising system using their GUC email, making them an advisor
export async function addAdvisor(req, res, next) {
  const { error, value } = emailSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const existing = await findStaffByEmail(value.email, res);
    if (!existing) return;
    if (!existing.isActive) {
      return res.status(409).json({ error: 'This staff account is deactivated' });
    }
    if (existing.role === 'advisor') {
      return res.status(409).json({ error: 'This advisor is already in the advising system' });
    }

    // The conditions are repeated so a concurrent add or deactivation cannot slip in
    const advisor = await User.findOneAndUpdate(
      { _id: existing._id, role: 'staff', isActive: true },
      { $set: { role: 'advisor' } },
      { returnDocument: 'after' }
    );
    if (!advisor) {
      return res.status(409).json({ error: 'This advisor is already in the advising system' });
    }

    const emailSent = await sendMembershipEmail(advisor, true);
    return res.status(201).json({ advisor: serializeAdvisor(advisor), emailSent });
  } catch (addError) {
    return next(addError);
  }
}

// #12 - Remove an advisor from the advising system using their GUC email. They stay a staff member and
// keep their history; their current students become unassigned so they can be reassigned (#14).
export async function removeAdvisor(req, res, next) {
  const { error, value } = emailSchema.validate({ email: req.params.email });
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const existing = await findStaffByEmail(value.email, res);
    if (!existing) return;

    const result = await endAdvising(existing._id, req.user._id);
    if (!result) {
      return res.status(409).json({ error: 'This staff member is not in the advising system' });
    }

    const emailSent = await sendMembershipEmail(result.advisor, false);
    return res.json({
      advisor: serializeAdvisor(result.advisor),
      unassignedStudents: result.unassignedStudents,
      emailSent,
    });
  } catch (removeError) {
    return next(removeError);
  }
}

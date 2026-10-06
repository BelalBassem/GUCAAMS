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

function serializeAdvisor(user) {
  return {
    id: user._id,
    fullName: user.fullName,
    email: user.email,
    isActive: user.isActive,
    isMember: user.advisingMembership?.isMember === true,
    addedAt: user.advisingMembership?.addedAt ?? null,
    removedAt: user.advisingMembership?.removedAt ?? null,
  };
}

// Finds an existing advisor account by email; responds and returns null when there is none
async function findAdvisorByEmail(email, res) {
  const user = await User.findOne({ email });
  if (!user) {
    res.status(404).json({ error: 'No user exists with this email' });
    return null;
  }
  if (user.role !== 'advisor') {
    res.status(400).json({ error: 'This user is not an advisor' });
    return null;
  }
  return user;
}

// #13 - Tell the advisor they were added to or removed from the advising system. The membership
// change has already been saved, so a failed email is reported to the caller instead of undoing it.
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

// Advisors currently in the advising system (e.g. to choose one when assigning a student)
export async function listAdvisors(req, res, next) {
  try {
    const advisors = await User.find({ role: 'advisor', 'advisingMembership.isMember': true }).sort({ fullName: 1 });
    return res.json({ advisors: advisors.map(serializeAdvisor) });
  } catch (error) {
    return next(error);
  }
}

// #11 - Look up an advisor by GUC email so their full name can be shown before adding them
export async function lookupAdvisor(req, res, next) {
  const { error, value } = emailSchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const advisor = await findAdvisorByEmail(value.email, res);
    if (!advisor) return;
    return res.json({ advisor: serializeAdvisor(advisor) });
  } catch (lookupError) {
    return next(lookupError);
  }
}

// #11 - Add an existing advisor account to the advising system using its GUC email
export async function addAdvisor(req, res, next) {
  const { error, value } = emailSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const existing = await findAdvisorByEmail(value.email, res);
    if (!existing) return;
    if (!existing.isActive) {
      return res.status(409).json({ error: 'This advisor account is deactivated' });
    }
    if (existing.advisingMembership?.isMember) {
      return res.status(409).json({ error: 'This advisor is already in the advising system' });
    }

    // The conditions are repeated so a concurrent add or deactivation cannot slip in
    const advisor = await User.findOneAndUpdate(
      { _id: existing._id, role: 'advisor', isActive: true, 'advisingMembership.isMember': { $ne: true } },
      { $set: { advisingMembership: { isMember: true, addedAt: new Date() } } },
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

// #12 - Remove an advisor from the advising system using their GUC email. The user and their history
// are kept; their current students become unassigned so they can be reassigned (#14).
export async function removeAdvisor(req, res, next) {
  const { error, value } = emailSchema.validate({ email: req.params.email });
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const existing = await findAdvisorByEmail(value.email, res);
    if (!existing) return;

    const removedAt = new Date();
    const advisor = await User.findOneAndUpdate(
      { _id: existing._id, role: 'advisor', 'advisingMembership.isMember': true },
      { $set: { 'advisingMembership.isMember': false, 'advisingMembership.removedAt': removedAt } },
      { returnDocument: 'after' }
    );
    if (!advisor) {
      return res.status(409).json({ error: 'This advisor is not in the advising system' });
    }

    const students = await User.find({ assignedAdvisor: advisor._id })
      .select('fullName email studentId')
      .sort({ fullName: 1 });
    // Each student's pointer and history change together; new assignments are already blocked
    // because the advisor is no longer a member
    await User.collection.updateMany({ assignedAdvisor: advisor._id }, [
      {
        $set: {
          advisorHistory: closedAdvisorHistory(removedAt, req.user._id, 'advisor_removed'),
          updatedAt: removedAt,
        },
      },
      { $unset: 'assignedAdvisor' },
    ]);

    const emailSent = await sendMembershipEmail(advisor, false);
    return res.json({
      advisor: serializeAdvisor(advisor),
      unassignedStudents: students.map((student) => ({
        id: student._id,
        fullName: student.fullName,
        email: student.email,
        studentId: student.studentId ?? null,
      })),
      emailSent,
    });
  } catch (removeError) {
    return next(removeError);
  }
}

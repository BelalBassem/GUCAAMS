import Joi from 'joi';
import mongoose from 'mongoose';
import User, { closedAdvisorHistory } from '../models/userModel.js';

const assignAdvisorSchema = Joi.object({
  advisorId: Joi.string().hex().length(24).required(),
});

// Other query parameters are ignored, as before #51
const listQuerySchema = Joi.object({
  search: Joi.string().trim().allow('').max(100),
}).unknown(true);

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function serializePerson(user) {
  return user ? { id: user._id, fullName: user.fullName, email: user.email } : null;
}

// #14 - Assign or reassign an advisor to an advising student. The previous assignment is closed in
// advisorHistory; nothing else on the student (schedule, requests, plans) is touched.
export async function assignAdvisor(req, res, next) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid student ID' });
  }
  const { error, value } = assignAdvisorSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const student = await User.findById(req.params.id).select('fullName email role studentId assignedAdvisor');
    if (!student) return res.status(404).json({ error: 'Student not found' });
    if (student.role !== 'advising_student') {
      return res.status(400).json({ error: 'Only advising students can be assigned an advisor' });
    }

    const advisor = await User.findById(value.advisorId);
    if (!advisor) return res.status(404).json({ error: 'Advisor not found' });
    if (advisor.role !== 'advisor') {
      return res.status(400).json({ error: 'The selected user is not an advisor' });
    }
    if (!advisor.isActive) {
      return res.status(409).json({ error: 'This advisor account is deactivated' });
    }
    if (!advisor.advisingMembership?.isMember) {
      return res.status(409).json({ error: 'This advisor is not in the advising system' });
    }

    const previousAdvisorId = student.assignedAdvisor ?? null;
    if (previousAdvisorId?.equals(advisor._id)) {
      return res.status(409).json({ error: 'The student is already assigned to this advisor' });
    }

    // Matching the advisor read above makes a concurrent reassignment fail instead of being overwritten
    const now = new Date();
    const result = await User.collection.updateOne(
      { _id: student._id, role: 'advising_student', assignedAdvisor: previousAdvisorId },
      [
        {
          $set: {
            advisorHistory: {
              $concatArrays: [
                closedAdvisorHistory(now, req.user._id, 'reassigned'),
                [{ advisor: advisor._id, assignedAt: now, assignedBy: req.user._id, endedAt: null }],
              ],
            },
            assignedAdvisor: advisor._id,
            updatedAt: now,
          },
        },
      ]
    );
    if (result.matchedCount === 0) {
      return res.status(409).json({ error: "The student's advisor was changed by another request, please try again" });
    }

    const previousAdvisor = previousAdvisorId
      ? await User.findById(previousAdvisorId).select('fullName email')
      : null;
    return res.json({
      student: {
        id: student._id,
        fullName: student.fullName,
        email: student.email,
        studentId: student.studentId ?? null,
        assignedAdvisor: serializePerson(advisor),
      },
      previousAdvisor: serializePerson(previousAdvisor),
    });
  } catch (assignError) {
    return next(assignError);
  }
}

// #50 - View a list of all advising students, including students assigned to other advisors
// #51 - ?search= matches part of the student ID, full name or GUC email, ignoring case
export async function listAdvisingStudents(req, res, next) {
  const { error, value } = listQuerySchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });

  const filter = { role: 'advising_student' };
  if (value.search) {
    const pattern = new RegExp(escapeRegex(value.search), 'i');
    filter.$or = [{ studentId: pattern }, { fullName: pattern }, { email: pattern }];
  }

  try {
    const students = await User.find(filter)
      .select('fullName email studentId major currentSemester scheduleStatus assignedAdvisor updatedAt')
      .populate('assignedAdvisor', 'fullName email')
      .sort({ fullName: 1 });

    return res.json({
      students: students.map((student) => ({
        id: student._id,
        fullName: student.fullName,
        email: student.email,
        studentId: student.studentId ?? null,
        major: student.major ?? null,
        currentSemester: student.currentSemester ?? null,
        scheduleStatus: student.scheduleStatus ?? null,
        assignedAdvisor: serializePerson(student.assignedAdvisor),
        updatedAt: student.updatedAt,
      })),
    });
  } catch (listError) {
    return next(listError);
  }
}

// #15 - View the name and GUC email of my assigned advisor (null when none is assigned)
export async function getMyAdvisor(req, res, next) {
  try {
    await req.user.populate('assignedAdvisor', 'fullName email');
    const advisor = req.user.assignedAdvisor;
    return res.json({ advisor: advisor ? { fullName: advisor.fullName, email: advisor.email } : null });
  } catch (error) {
    return next(error);
  }
}

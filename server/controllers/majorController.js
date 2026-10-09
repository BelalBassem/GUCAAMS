import Joi from 'joi';
import mongoose from 'mongoose';
import Major from '../models/majorModel.js';
import User, { STUDENT_ROLES } from '../models/userModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import { withCurriculumTransaction } from '../config/offeringTransactions.js';
import { calculateStudentStanding, standingChanges, idOf } from '../config/studentStanding.js';
import { readStandingContext } from './studentStandingService.js';

export async function updateElectiveRequirements(req, res, next) {
  const schema = Joi.object({ requiredElectivesBySemester: Joi.array().length(2).unique('semester').items(Joi.object({
    semester: Joi.number().integer().valid(9, 10).required(), count: Joi.number().integer().min(0).max(10).required(),
  }).unknown(false)).required() }).unknown(false).required();
  const { error, value } = schema.validate(req.body);
  if (!mongoose.isObjectIdOrHexString(req.params.id) || error) return res.status(400).json({ error: error?.details[0].message ?? 'Invalid major ID' });
  try {
    const major = await withCurriculumTransaction(async (session) => {
      const major = await Major.findById(req.params.id).session(session);
      if (!major) throw Object.assign(new Error('Major not found'), { status: 404 });
      const entries = value.requiredElectivesBySemester.sort((a, b) => a.semester - b.semester);
      if (JSON.stringify(major.requiredElectivesBySemester?.map(({ semester, count }) => ({ semester, count }))) === JSON.stringify(entries)) return major;
      if (await ElectiveSchedule.exists({ major: major._id }).session(session)) throw Object.assign(new Error('Delete this major’s elective schedules before changing its requirements'), { status: 409 });
      major.requiredElectivesBySemester = entries;
      await major.save({ session });
      // One batch read and shared student write locks, matching standing backfill.
      const filter = { major: major._id, role: { $in: STUDENT_ROLES } };
      await User.updateMany(filter, { $inc: { __v: 1 } }, { session, timestamps: false });
      const students = await User.find(filter).session(session).lean();
      const context = await readStandingContext(students.map((row) => row._id), session);
      const writes = [];
      for (const student of students) {
        const standing = calculateStudentStanding({ student, ...context,
          records: context.records.filter((row) => idOf(row.student) === idOf(student)),
          approvals: context.approvals.filter((row) => idOf(row.student) === idOf(student)) });
        const changes = standingChanges(student, standing, { trigger: 'ELECTIVE_REQUIREMENTS' });
        if (Object.keys(changes).length) {
          await User.hydrate({ ...student, ...changes, password: 'validation-only' }).validate();
          writes.push({ updateOne: { filter: { _id: student._id }, update: { $set: changes } } });
        }
      }
      if (writes.length) await User.bulkWrite(writes, { session, ordered: true });
      return major;
    });
    return res.json({ major });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    return next(error);
  }
}

export async function listMajors(req, res, next) {
  const filter = {};
  if (req.query.facultyId) {
    if (!mongoose.isValidObjectId(req.query.facultyId)) {
      return res.status(400).json({ error: 'Invalid faculty ID' });
    }
    filter.faculty = req.query.facultyId;
  }

  const querySchema = Joi.object({ facultyId: Joi.string().hex().length(24) }).unknown(false);
  const { error } = querySchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const majors = await Major.find(filter).populate({ path: 'faculty', select: 'name' }).sort({ name: 1 });
    return res.json({ majors });
  } catch (queryError) {
    return next(queryError);
  }
}

import Joi from 'joi';
import mongoose from 'mongoose';
import Major from '../models/majorModel.js';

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

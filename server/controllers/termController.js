import Joi from 'joi';
import mongoose from 'mongoose';
import AcademicTerm from '../models/termModel.js';
import { deriveTermDetails, TERM_NAME_MESSAGE } from '../config/termDetails.js';

const termFields = {
  name: Joi.string().custom((name, helpers) => (
    deriveTermDetails(name) ? name : helpers.message(TERM_NAME_MESSAGE)
  )),
  termStart: Joi.date().iso(),
  termEnd: Joi.date().iso(),
  teachingStart: Joi.date().iso(),
  teachingEnd: Joi.date().iso(),
  advisingStart: Joi.date().iso(),
  advisingEnd: Joi.date().iso(),
  scheduleSwapStart: Joi.date().iso(),
  scheduleSwapEnd: Joi.date().iso(),
};

const createTermSchema = Joi.object(
  Object.fromEntries(Object.entries(termFields).map(([key, schema]) => [key, schema.required()]))
).required();
const updateTermSchema = Joi.object({ ...termFields, isActive: Joi.boolean().strict() }).min(1).required();

function validateId(id, res) {
  if (mongoose.isValidObjectId(id)) return true;
  res.status(400).json({ error: 'Invalid term ID' });
  return false;
}

function handleError(error, res, next) {
  if (error?.code === 11000) {
    if (error.keyPattern?.isActive || error.message?.includes('single_active_term')) {
      return res.status(409).json({ error: 'Another term is active; retry activating this term' });
    }
    return res.status(409).json({ error: 'A term with this name already exists' });
  }
  if (error?.name === 'ValidationError' || error?.name === 'CastError') {
    return res.status(400).json({ error: error.message });
  }
  return next(error);
}

async function writeTerm(id, changes) {
  // Ensure the unique active-term index exists before switching terms.
  await AcademicTerm.init();
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const term = await AcademicTerm.findOne({ _id: id, isArchived: false }, null, { session });
      if (!term) return null;
      term.set(changes);
      // Validate the merged dates before changing any other term.
      await term.validate();
      if (term.isActive) {
        await AcademicTerm.updateMany(
          { _id: { $ne: term._id }, isActive: true },
          { $set: { isActive: false } },
          { session },
        );
      }
      await term.save({ session });
      return term;
    }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  } finally {
    await session.endSession();
  }
}

export async function listTerms(req, res, next) {
  try {
    const terms = await AcademicTerm.find({ isArchived: false }).sort({ name: 1 });
    return res.json({ terms });
  } catch (error) {
    return next(error);
  }
}

export async function getTerm(req, res, next) {
  if (!validateId(req.params.id, res)) return;
  try {
    const term = await AcademicTerm.findOne({ _id: req.params.id, isArchived: false });
    if (!term) return res.status(404).json({ error: 'Term not found' });
    return res.json({ term });
  } catch (error) {
    return handleError(error, res, next);
  }
}

export async function createTerm(req, res, next) {
  const { error, value } = createTermSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const term = await AcademicTerm.create(value);
    return res.status(201).json({ term });
  } catch (createError) {
    return handleError(createError, res, next);
  }
}

export async function updateTerm(req, res, next) {
  if (!validateId(req.params.id, res)) return;
  const { error, value } = updateTermSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });

  try {
    const term = await writeTerm(req.params.id, value);
    if (!term) return res.status(404).json({ error: 'Term not found' });
    return res.json({ term });
  } catch (updateError) {
    return handleError(updateError, res, next);
  }
}

export async function archiveTerm(req, res, next) {
  if (!validateId(req.params.id, res)) return;
  try {
    const term = await writeTerm(req.params.id, { isArchived: true, isActive: false });
    if (!term) return res.status(404).json({ error: 'Term not found' });
    return res.status(204).end();
  } catch (error) {
    return handleError(error, res, next);
  }
}

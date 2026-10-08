import { cohortSchema, objectId, toCohort } from '../config/generatedScheduleCohort.js';
import { assignCohort, listCohortAssignments, unassignCohort } from './generatedScheduleAssignmentService.js';

function handleError(error, res, next) {
  if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
  if (error.code === 11000 || error.name === 'VersionError' || error.hasErrorLabel?.('TransientTransactionError')) {
    return res.status(409).json({ error: 'Concurrent assignment change; reload and try again', code: 'ASSIGNMENT_CHANGED' });
  }
  if (['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) return res.status(400).json({ error: error.message });
  return next(error);
}

export async function assign(req, res, next) {
  const { error, value } = cohortSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try {
    const result = await assignCohort(toCohort(value));
    return res.status(result.assignedCount ? 201 : 200).json(result);
  } catch (error) { return handleError(error, res, next); }
}

export async function list(req, res, next) {
  const { error, value } = cohortSchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  try { return res.json(await listCohortAssignments(toCohort(value))); }
  catch (error) { return handleError(error, res, next); }
}

export async function unassign(req, res, next) {
  const { error, value } = cohortSchema.validate(req.query);
  if (error) return res.status(400).json({ error: error.details[0].message });
  if (req.params.studentId !== undefined && objectId.required().validate(req.params.studentId).error) {
    return res.status(400).json({ error: 'Invalid student ID; use User._id' });
  }
  try { return res.json(await unassignCohort(toCohort(value), req.params.studentId)); }
  catch (error) { return handleError(error, res, next); }
}

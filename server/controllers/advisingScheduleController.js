import Joi from 'joi';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import Term from '../models/termModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import { readBuilderContext, readBuilderState, getBuilder, availableSlots, validateBuilder,
  saveCourseSlots, markBuilderReady, processBuilder, reopenBuilder, addBachelorProject, advisingError } from './advisingScheduleService.js';
import { notifyScheduleStatus } from '../config/notifications.js';

const objectId = Joi.string().hex().length(24).lowercase();
const revision = Joi.number().integer().min(0).max(Number.MAX_SAFE_INTEGER).required();
const slotsBody = Joi.object({ slotIds: Joi.array().items(Joi.string().min(1).max(240)).max(90).unique().required(),
  expectedRevision: revision }).unknown(false).required();
const readyBody = Joi.object({ expectedRevision: revision }).unknown(false).required();
const bachelorBody = Joi.object({ academicTermId: objectId.required(), expectedRevision: revision }).unknown(false).required();
const reopenBody = Joi.object({ expectedRevision: revision,
  reason: Joi.string().trim().min(1).required()
    .messages({ 'string.empty': 'A reason is required to reopen the schedule', 'any.required': 'A reason is required to reopen the schedule' }) })
  .unknown(false).required();
const findQuery =Joi.object({ studentId: objectId.required() }).unknown(false).required();

export function builderHandler(action, schema = null, successStatus = 200) {
  return async (req, res, next) => {
    if (['draftId', 'offeringId'].some((field) => req.params[field] != null && !mongoose.isObjectIdOrHexString(req.params[field]))) {
      return res.status(400).json({ error: 'Invalid draft or offering ID', code: 'INVALID_REQUEST' });
    }
    for (const field of ['draftId', 'offeringId']) if (req.params[field] != null) req.params[field] = String(req.params[field]).toLowerCase();
    const { error, value } = schema ? schema.validate(req.body) : { value: req.body };
    if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });
    try { return res.status(successStatus).json(await action(req, value)); }
    catch (error) {
      if (error.status) return res.status(error.status).json({ error: error.message, code: error.code,
        ...(error.issues ? { issues: error.issues } : {}), ...(error.blockers ? { blockers: error.blockers } : {}) });
      if (['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) return res.status(400).json({ error: error.message, code: 'INVALID_REQUEST' });
      return next(error);
    }
  };
}

export const findDraftSchedule = builderHandler(async (req) => {
  const { error, value } = findQuery.validate(req.query);
  if (error) throw advisingError(400, 'INVALID_QUERY', error.details[0].message);
  const student = await User.findById(value.studentId).lean();
  if (!student) throw advisingError(404, 'STUDENT_NOT_FOUND', 'Student not found');
  if (req.user.role === 'advisor' && String(student.assignedAdvisor) !== String(req.user._id)) {
    throw advisingError(403, 'NOT_ASSIGNED_ADVISOR', 'Only the currently assigned Advisor or a Coordinator can access this draft');
  }
  if (!student.isActive || student.role !== 'advising_student') throw advisingError(409, 'INVALID_ADVISING_STUDENT', 'An active advising student is required');
  const term = await Term.findOne({ isActive: true, isArchived: { $ne: true } }).lean();
  if (!term) throw advisingError(409, 'NO_ACTIVE_TERM', 'No active academic term is available');
  const draft = await DraftSchedule.findOne({ student: student._id, academicTerm: term._id }).lean();
  return draft ? getBuilder(draft._id, req.user) : { schedule: null };
});
export const getDraftSchedule = builderHandler((req) => getBuilder(req.params.draftId, req.user));
export const putBachelorProject = builderHandler((req, value) => addBachelorProject(
  req.params.draftId, req.user, value.academicTermId, value.expectedRevision,
), bachelorBody);
export const getDraftCourseOptions = builderHandler(async (req) => {
  const context = await readBuilderContext(req.params.draftId, req.user);
  return (await readBuilderState(context)).options;
});
export const getDraftCourseSlots = builderHandler(async (req) => {
  const context = await readBuilderContext(req.params.draftId, req.user);
  return availableSlots(context, await readBuilderState(context), req.params.offeringId);
});
export const putDraftCourseSlots = builderHandler((req, value) => saveCourseSlots(req.params.draftId, req.user,
  req.params.offeringId, value.slotIds, value.expectedRevision), slotsBody);
export const getDraftValidation = builderHandler(async (req) => {
  const context = await readBuilderContext(req.params.draftId, req.user);
  return validateBuilder(context, await readBuilderState(context));
});
// #117 - tells the student after the status change is committed. A repeat that changed
// nothing (unchanged: true), such as editing an already Ready schedule, sends nothing.
async function notifyIfChanged(action, result, reason = null) {
  if (!result.unchanged) await notifyScheduleStatus(action, result.schedule.student, reason);
  return result;
}
export const readyDraftSchedule = builderHandler(async (req, value) => notifyIfChanged('READY_FOR_STUDENT_REVIEW',
  await markBuilderReady(req.params.draftId, req.user, value.expectedRevision)), readyBody);
// #81 and #82
export const processDraftSchedule = builderHandler(async (req, value) => notifyIfChanged('PROCESSED',
  await processBuilder(req.params.draftId, req.user, value.expectedRevision)), readyBody);
export const reopenDraftSchedule = builderHandler(async (req, value) => notifyIfChanged('REOPENED',
  await reopenBuilder(req.params.draftId, req.user, value.expectedRevision, value.reason), value.reason), reopenBody);

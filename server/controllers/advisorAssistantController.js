import Joi from 'joi';
import mongoose from 'mongoose';
import { builderHandler } from './advisingScheduleController.js';
import { advisingError } from './advisingScheduleService.js';
import { RUN_KINDS } from '../models/advisorAssistantRunModel.js';
import { applyScheduleOption, assistantStatus, listRuns, readRun, startRun } from './advisorAssistantService.js';

const objectId = Joi.string().hex().length(24).lowercase();
const startBody = Joi.object({ studentId: objectId.required(), kind: Joi.string().valid(...RUN_KINDS).required(),
  interests: Joi.string().trim().allow('').max(500).default('') }).unknown(false).required();
const applyBody = Joi.object({ expectedRevision: Joi.number().integer().min(0).max(Number.MAX_SAFE_INTEGER).required() }).unknown(false).required();
const listQuery = Joi.object({ studentId: objectId.required(), kind: Joi.string().valid(...RUN_KINDS) }).unknown(false).required();

const validRunId = (req) => {
  if (!mongoose.isObjectIdOrHexString(req.params.runId)) throw advisingError(400, 'INVALID_REQUEST', 'Invalid run ID');
  return String(req.params.runId).toLowerCase();
};

export const getAssistantStatus = builderHandler(async () => assistantStatus());
export const postAssistantRun = builderHandler(async (req, value) => ({ run: await startRun({ actor: req.user, ...value }) }), startBody, 202);
export const getAssistantRun = builderHandler(async (req) => ({ run: await readRun(validRunId(req), req.user) }));
export const listAssistantRuns = builderHandler(async (req) => {
  const { error, value } = listQuery.validate(req.query);
  if (error) throw advisingError(400, 'INVALID_QUERY', error.details[0].message);
  return { runs: await listRuns({ actor: req.user, ...value }) };
});
export const applyAssistantOption = builderHandler(async (req, value) => applyScheduleOption({ actor: req.user, runId: validRunId(req),
  optionId: String(req.params.optionId).slice(0, 40), expectedRevision: value.expectedRevision }), applyBody);

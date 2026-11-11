import Joi from 'joi';
import { objectId } from '../config/generatedScheduleCohort.js';
import { submitSwapRequest, editSwapRequest, listVisibleSwapRequests, completeSwapRequest, listMySwapRequests, withdrawSwapRequest } from './swapRequestService.js';

// Technical input-size safeguard only; stored preferences are normalized and eligibility-checked.
const MAX_PREFERENCE_INPUT = 100;
const positiveInteger = Joi.number().integer().min(1).strict();
// Every preference is an exact lecture group and tutorial; a missing or null tutorialNumber is rejected.
const preference = Joi.object({
  groupNumber: positiveInteger.required(),
  tutorialNumber: positiveInteger.required(),
}).unknown(false);
const preferencesSchema = Joi.object({
  preferences: Joi.array().items(preference.required()).min(1).max(MAX_PREFERENCE_INPUT).required(),
}).unknown(false).required();

export function handleSwapRequestError(error, res, next) {
  if (error.status) return res.status(error.status).json({ error: error.message, code: error.code, ...(error.details ?? {}) });
  if (['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) return res.status(400).json({ error: error.message });
  if (error.name === 'VersionError' || error.hasErrorLabel?.('TransientTransactionError')) {
    return res.status(409).json({ error: 'Swap request changed; reload and try again', code: 'SWAP_REQUEST_CHANGED' });
  }
  return next(error);
}

// Set by the route's first middleware; never taken from client input.
const receiptTime = (req) => (req.swapReceivedAt instanceof Date ? req.swapReceivedAt : null);

export async function createSwapRequest(req, res, next) {
  const receivedAt = receiptTime(req);
  if (!receivedAt) return next(new Error('Swap request receipt time is missing'));
  const { error, value } = preferencesSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });
  try {
    return res.status(201).json(await submitSwapRequest(req.user._id, value.preferences, receivedAt));
  } catch (error) { return handleSwapRequestError(error, res, next); }
}

export async function updateSwapRequest(req, res, next) {
  const receivedAt = receiptTime(req);
  if (!receivedAt) return next(new Error('Swap request receipt time is missing'));
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid swap request ID', code: 'INVALID_ID' });
  const { error, value } = preferencesSchema.validate(req.body);
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_REQUEST' });
  try {
    // A no-op edit also returns 200, with unchanged: true.
    return res.json(await editSwapRequest(req.user._id, req.params.id, value.preferences, receivedAt));
  } catch (error) { return handleSwapRequestError(error, res, next); }
}

// #36: anonymous OPEN requests the student is eligible to see.
export async function getVisibleSwapRequests(req, res, next) {
  const receivedAt = receiptTime(req);
  if (!receivedAt) return next(new Error('Swap request receipt time is missing'));
  try {
    return res.json(await listVisibleSwapRequests(req.user._id, receivedAt));
  } catch (error) { return handleSwapRequestError(error, res, next); }
}

// #37: completion takes no input; anything in the body is rejected.
const emptyBody = Joi.object({}).unknown(false);

export async function completeSwapRequestHandler(req, res, next) {
  const receivedAt = receiptTime(req);
  if (!receivedAt) return next(new Error('Swap request receipt time is missing'));
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid swap request ID', code: 'INVALID_ID' });
  if (emptyBody.validate(req.body ?? {}).error) return res.status(400).json({ error: 'This request takes no body', code: 'INVALID_REQUEST' });
  try {
    return res.json(await completeSwapRequest(req.user._id, req.params.id, receivedAt));
  } catch (error) { return handleSwapRequestError(error, res, next); }
}

// #38: the student's own swap requests and the swaps they completed. Genuine expiry is persisted
// first, so every status returned is the stored one.
export async function getMySwapRequests(req, res, next) {
  const receivedAt = receiptTime(req);
  if (!receivedAt) return next(new Error('Swap request receipt time is missing'));
  try {
    return res.json(await listMySwapRequests(req.user._id, receivedAt));
  } catch (error) { return handleSwapRequestError(error, res, next); }
}

// #39: withdrawal takes no input; anything in the body is rejected.
export async function withdrawSwapRequestHandler(req, res, next) {
  const receivedAt = receiptTime(req);
  if (!receivedAt) return next(new Error('Swap request receipt time is missing'));
  if (objectId.required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid swap request ID', code: 'INVALID_ID' });
  if (emptyBody.validate(req.body ?? {}).error) return res.status(400).json({ error: 'This request takes no body', code: 'INVALID_REQUEST' });
  try {
    return res.json(await withdrawSwapRequest(req.user._id, req.params.id, receivedAt));
  } catch (error) { return handleSwapRequestError(error, res, next); }
}

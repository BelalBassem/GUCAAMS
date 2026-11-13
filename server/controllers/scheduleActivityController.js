import Joi from 'joi';
import { listScheduleActivity, SCHEDULE_ACTIONS } from './scheduleActivityService.js';

// #123-125: schedule activity history (processing and reopening), read-only.
// Coordinators and Administrators; the route applies the role check.

const objectId = Joi.string().trim().hex().length(24);
// Strict calendar dates: YYYY-MM-DD and a real day (2026-02-30 is refused).
const dateOnly = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).custom((value, helpers) => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : helpers.error('any.invalid');
});
// An empty value means "no filter", so a cleared filter can still be sent.
const listSchema = Joi.object({
  studentId: objectId.allow(''),
  action: Joi.string().valid(...SCHEDULE_ACTIONS).allow(''),
  fromDate: dateOnly.allow(''),
  toDate: dateOnly.allow(''),
  search: Joi.string().trim().max(100).allow(''),
}).unknown(false);

// GET /api/schedule-activity?studentId=&action=&fromDate=&toDate=&search=
// Every matching entry, newest first: { entries }.
export async function listScheduleActivityHandler(req, res, next) {
  const { error, value } = listSchema.validate(req.query ?? {});
  if (error) return res.status(400).json({ error: error.details[0].message, code: 'INVALID_QUERY' });
  if (value.fromDate && value.toDate && value.fromDate > value.toDate) {
    return res.status(400).json({ error: 'fromDate must be on or before toDate', code: 'INVALID_QUERY' });
  }
  try {
    return res.json(await listScheduleActivity(value));
  } catch (listError) {
    if (listError.status && listError.code) return res.status(listError.status).json({ error: listError.message, code: listError.code });
    return next(listError);
  }
}

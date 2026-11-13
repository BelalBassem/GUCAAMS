import Joi from 'joi';
import { exportScheduleActivityCsv, listScheduleActivity, SCHEDULE_ACTIONS } from './scheduleActivityService.js';

// #123-126: schedule activity history (processing and reopening), read-only, with a CSV export.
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

// The validated query shared by the list and the export, or null after a 400 INVALID_QUERY was sent.
function validatedQuery(req, res) {
  const { error, value } = listSchema.validate(req.query ?? {});
  if (error) {
    res.status(400).json({ error: error.details[0].message, code: 'INVALID_QUERY' });
    return null;
  }
  if (value.fromDate && value.toDate && value.fromDate > value.toDate) {
    res.status(400).json({ error: 'fromDate must be on or before toDate', code: 'INVALID_QUERY' });
    return null;
  }
  return value;
}

// Service errors that carry an HTTP status and code are returned as they are; anything else goes to next().
function handleServiceError(serviceError, res, next) {
  if (serviceError.status && serviceError.code) return res.status(serviceError.status).json({ error: serviceError.message, code: serviceError.code });
  return next(serviceError);
}

// GET /api/schedule-activity?studentId=&action=&fromDate=&toDate=&search=
// Every matching entry, newest first: { entries }.
export async function listScheduleActivityHandler(req, res, next) {
  const value = validatedQuery(req, res);
  if (!value) return undefined;
  try {
    return res.json(await listScheduleActivity(value));
  } catch (listError) {
    return handleServiceError(listError, res, next);
  }
}

// #126: GET /api/schedule-activity/export?studentId=&action=&fromDate=&toDate=&search=
// The same entries as the list for the same query, as a CSV download (UTF-8 with a byte order mark).
export async function exportScheduleActivityHandler(req, res, next) {
  const value = validatedQuery(req, res);
  if (!value) return undefined;
  try {
    const { fileName, content } = await exportScheduleActivityCsv(value);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(content);
  } catch (exportError) {
    return handleServiceError(exportError, res, next);
  }
}

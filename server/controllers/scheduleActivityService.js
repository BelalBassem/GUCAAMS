import mongoose from 'mongoose';
import User from '../models/userModel.js';
import ScheduleActivity, { SCHEDULE_ACTIONS } from '../models/scheduleActivityModel.js';

// #123: read-only schedule activity history (Coordinators and Administrators).
// Entries are written only by #81/#82 (advisingScheduleService recordActivity) in the same
// transaction as processing or reopening; this service never creates, edits or deletes them.
//
// Prepared for #124 (filter by action and date range) and #125 (search by student ID,
// staff name or staff email). Input is expected to be validated by the controller first.

export { SCHEDULE_ACTIONS };

export const activityError = (status, code, message) => Object.assign(new Error(message), { status, code });

// Dates are compared as calendar days in the university's timezone, like the other staff lists.
const activityDay = { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Africa/Cairo' } };
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The MongoDB filter for the history.
//   studentId: the student's account _id (one student's history); omitted for every entry
//   action:    PROCESSED or REOPENED (#124)
//   fromDate, toDate: 'YYYY-MM-DD', inclusive, Cairo calendar day of createdAt (#124)
//   search:    literal, case-insensitive; matches the student's student ID (e.g. 64-12345) or the
//              staff name or email recorded on the entry at the time of the action (#125)
export async function scheduleActivityFilter({ studentId, action, fromDate, toDate, search } = {}) {
  const filter = {};
  const and = [];
  if (studentId) {
    if (!mongoose.isValidObjectId(studentId)) throw activityError(400, 'INVALID_QUERY', 'studentId must be a valid id');
    filter.student = new mongoose.Types.ObjectId(String(studentId));
  }
  if (action) {
    if (!SCHEDULE_ACTIONS.includes(action)) throw activityError(400, 'INVALID_QUERY', `action must be one of ${SCHEDULE_ACTIONS.join(', ')}`);
    filter.action = action;
  }
  const dates = [];
  if (fromDate) dates.push({ $gte: [activityDay, fromDate] });
  if (toDate) dates.push({ $lte: [activityDay, toDate] });
  if (dates.length) filter.$expr = { $and: dates };
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    const students = await User.distinct('_id', { studentId: pattern });
    and.push({ $or: [
      { student: { $in: students } },
      { 'performedBy.fullName': pattern },
      { 'performedBy.email': pattern },
    ] });
  }
  if (and.length) filter.$and = and;
  return filter;
}

// One entry in the frontend contract (client/src/services/activityService.js):
//   { _id, student: { _id, fullName, studentId }, action, version, staff: { fullName, email, role }, at, reason }
// The staff snapshot is returned as stored, including its lowercase role.
export function toActivityEntry(entry, studentsById = new Map()) {
  const student = studentsById.get(String(entry.student));
  return {
    _id: entry._id,
    student: { _id: entry.student, fullName: student?.fullName ?? null, studentId: student?.studentId ?? null },
    action: entry.action,
    version: entry.scheduleRevision,
    staff: {
      fullName: entry.performedBy?.fullName ?? null,
      email: entry.performedBy?.email ?? null,
      role: entry.performedBy?.role ?? null,
    },
    at: entry.createdAt,
    reason: entry.reason ?? null,
  };
}

// GET /schedule-activity: every matching entry, newest first, as { entries }.
export async function listScheduleActivity(query = {}) {
  const filter = await scheduleActivityFilter(query);
  const rows = await ScheduleActivity.find(filter)
    .select('student action scheduleRevision performedBy reason createdAt')
    .sort({ createdAt: -1, _id: -1 })
    .lean();
  const ids = [...new Set(rows.map((row) => String(row.student)))];
  const students = ids.length ? await User.find({ _id: { $in: ids } }).select('fullName studentId').lean() : [];
  const studentsById = new Map(students.map((student) => [String(student._id), student]));
  return { entries: rows.map((row) => toActivityEntry(row, studentsById)) };
}

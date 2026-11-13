import mongoose from 'mongoose';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import ScheduleActivity, { SCHEDULE_ACTIONS } from '../models/scheduleActivityModel.js';

// #123: read-only schedule activity history (Coordinators and Administrators).
// Entries are written only by #81/#82 (advisingScheduleService recordActivity) in the same
// transaction as processing or reopening; this service never creates, edits or deletes them.
//
// Prepared for #124 (filter by action and date range) and #125 (search by student ID,
// staff name or staff email). #126 exports the same entries as CSV.
// Input is expected to be validated by the controller first.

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

const LIST_FIELDS = 'student action scheduleRevision performedBy reason createdAt';

// The matching entries, newest first, with their students' names and student IDs. Shared by the list
// and the export, so both apply exactly the same filters, search and order. Reads only.
async function readActivity(query, fields) {
  const filter = await scheduleActivityFilter(query);
  const rows = await ScheduleActivity.find(filter).select(fields).sort({ createdAt: -1, _id: -1 }).lean();
  const ids = [...new Set(rows.map((row) => String(row.student)))];
  const students = ids.length ? await User.find({ _id: { $in: ids } }).select('fullName studentId').lean() : [];
  return { rows, studentsById: new Map(students.map((student) => [String(student._id), student])) };
}

// GET /schedule-activity: every matching entry, newest first, as { entries }.
export async function listScheduleActivity(query = {}) {
  const { rows, studentsById } = await readActivity(query, LIST_FIELDS);
  return { entries: rows.map((row) => toActivityEntry(row, studentsById)) };
}

// ---- #126: export the displayed history as CSV

export const ACTIVITY_CSV_COLUMNS = Object.freeze(['Student ID', 'Student name', 'Academic term', 'Action',
  'Schedule version', 'Staff name', 'Staff GUC email', 'Staff role', 'Date and time', 'Reopening reason']);
const ACTION_LABELS = Object.freeze({ PROCESSED: 'Processed', REOPENED: 'Reopened' });
const ROLE_LABELS = Object.freeze({ advisor: 'Advisor', coordinator: 'Coordinator' });
// Written as an escape so the byte order mark stays visible in the source.
const UTF8_BOM = '\u{FEFF}';

// One formatter for Cairo local time on a 24-hour clock, created once and reused for every row.
const CAIRO_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// The parts of a moment in Cairo local time.
function cairoParts(date) {
  return Object.fromEntries(CAIRO_FORMAT.formatToParts(date).map((part) => [part.type, part.value]));
}

// 'YYYY-MM-DD HH:mm' in Cairo time; empty for a missing or invalid date.
export function formatCairoDateTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (value == null || !Number.isFinite(date.getTime())) return '';
  const { year, month, day, hour, minute } = cairoParts(date);
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

// schedule-activity-history-YYYY-MM-DD.csv, dated by the export day in Cairo.
export function scheduleActivityFileName(now = new Date()) {
  const { year, month, day } = cairoParts(now);
  return `schedule-activity-history-${year}-${month}-${day}.csv`;
}

// One CSV cell. Text that a spreadsheet would run as a formula (starting with =, +, -, @, tab or
// carriage return, also after leading spaces) is prefixed with an apostrophe so it stays plain text.
// Every cell is quoted and inner quotes are doubled, so commas and line breaks stay inside the cell.
export function csvCell(value) {
  if (value == null) return '""';
  let text = String(value);
  if (typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

// The CSV text: a UTF-8 byte order mark (so Excel reads Arabic names correctly), the header row,
// then one row per entry, with CRLF line endings.
export function toActivityCsv(entries, termNamesById = new Map()) {
  const rows = entries.map((entry) => [
    entry.student.studentId,
    entry.student.fullName,
    termNamesById.get(String(entry.academicTerm)) ?? null,
    ACTION_LABELS[entry.action] ?? entry.action,
    entry.version,
    entry.staff.fullName,
    entry.staff.email,
    ROLE_LABELS[entry.staff.role] ?? entry.staff.role,
    formatCairoDateTime(entry.at),
    entry.reason,
  ]);
  return `${UTF8_BOM}${[ACTIVITY_CSV_COLUMNS, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

// GET /schedule-activity/export: the same entries as the list for the same query, newest first,
// as { fileName, content }. Term names are read in one query; the JSON list is unchanged.
export async function exportScheduleActivityCsv(query = {}, now = new Date()) {
  const { rows, studentsById } = await readActivity(query, `${LIST_FIELDS} academicTerm`);
  const termIds = [...new Set(rows.map((row) => String(row.academicTerm)).filter((id) => id !== 'undefined' && id !== 'null'))];
  const terms = termIds.length ? await AcademicTerm.find({ _id: { $in: termIds } }).select('name').lean() : [];
  const termNamesById = new Map(terms.map((term) => [String(term._id), term.name]));
  const entries = rows.map((row) => ({ ...toActivityEntry(row, studentsById), academicTerm: row.academicTerm }));
  return { fileName: scheduleActivityFileName(now), content: toActivityCsv(entries, termNamesById) };
}

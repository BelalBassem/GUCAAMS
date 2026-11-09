import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User, { STUDENT_ROLES } from '../models/userModel.js';
import { standingChanges } from '../config/studentStanding.js';
import { readStudentStanding, readStandingContext } from '../controllers/studentStandingService.js';
import { withAcademicRecordTransaction } from '../controllers/academicRecordWriteService.js';
import { ACADEMIC_STANDINGS } from '../config/studentGpa.js';
import Major from '../models/majorModel.js';

const idOf = (value) => String(value?._id ?? value);

// Read each collection once per preview/transaction, rather than once per student.
// Transaction reads happen only after the shared curriculum and student write locks.
async function planStandingUpdates(students, session, asOf) {
  const context = await readStandingContext(students.map((student) => student._id), session);
  const majors = await Major.find({ _id: { $in: students.map((student) => student.major).filter(Boolean) } }).select('_id').session(session).lean();
  const knownMajorIds = new Set(majors.map(idOf));
  const groupByStudent = (rows) => {
    const grouped = new Map();
    for (const row of rows) {
      const key = idOf(row.student);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(row);
    }
    return grouped;
  };
  const records = groupByStudent(context.records);
  const approvals = groupByStudent(context.approvals);
  const planned = [];
  for (const student of students) {
    const standing = await readStudentStanding(student, session, { asOf, knownMajorIds,
      context: { ...context, records: records.get(idOf(student)) ?? [], approvals: approvals.get(idOf(student)) ?? [] } });
    if (standing.standingConfigurationIssues.length) throw Object.assign(new Error(
      `Standing preflight failed for ${student.studentId ?? student._id}: ${standing.standingConfigurationIssues.join('; ')}`), { status: 409 });
    const changes = standingChanges(student, standing, { asOf, trigger: 'BACKFILL' });
    // Mongoose bulk update operations do not run update validators. Validate the
    // resulting documents before issuing the bulk write, including enum values.
    try { await User.hydrate({ ...student, ...changes, password: 'validation-only' }).validate(); }
    catch (validation) { throw Object.assign(new Error(
      `Standing validation failed for ${student.studentId ?? student._id}: ${Object.keys(validation.errors ?? {}).join(', ')}`), { status: 409 }); }
    planned.push({ student, standing, changes });
  }
  return planned;
}

export async function runStudentStandingBackfill({ apply = false, log = console.log, asOf = new Date() } = {}) {
  const students = await User.find({ role: { $in: STUDENT_ROLES } }).sort({ _id: 1 }).lean();
  const planned = students.length ? await planStandingUpdates(students, null, asOf) : [];
  const changed = planned.filter(({ changes }) => Object.keys(changes).length);
  const result = { students: students.length, updated: 0, converted: 0, applied: apply };
  const counts = Object.fromEntries(Object.values(ACADEMIC_STANDINGS).map((standing) => [standing, 0]));
  for (const { standing, changes } of planned) {
    counts[standing.academicStanding] += 1;
    if (changes.role) result.converted += 1;
  }
  result.updated = changed.length;
  log(`Students: ${result.students}; academic standing/GPA updates: ${result.updated}; conversions to advising: ${result.converted}.`);
  log(`Preflight academic standings: ${Object.entries(counts).map(([label, count]) => `${label}: ${count}`).join('; ')}.`);
  if (!apply) { log('Preview only. Pass --apply to write the changes.'); return result; }
  if (changed.length) {
    const applied = await withAcademicRecordTransaction(async (session) => {
      const filter = { _id: { $in: changed.map(({ student }) => student._id) }, role: { $in: STUDENT_ROLES } };
      // The same __v increment as lockStudentForAcademicRecords, acquired in one
      // command so a whole backfill fits within MongoDB's transaction lifetime.
      const locked = await User.updateMany(filter, { $inc: { __v: 1 } }, { session, timestamps: false });
      if (locked.matchedCount !== changed.length) throw Object.assign(new Error('A student changed since preflight; no changes committed'), { status: 409 });
      const currentStudents = await User.find(filter).sort({ _id: 1 }).session(session).lean();
      const currentPlan = await planStandingUpdates(currentStudents, session, asOf);
      const updates = currentPlan.filter(({ changes }) => Object.keys(changes).length);
      if (updates.length) await User.bulkWrite(updates.map(({ student, changes }) => ({
        updateOne: { filter: { _id: student._id }, update: { $set: changes } },
      })), { session, ordered: true });
      return { updated: updates.length, converted: updates.filter(({ changes }) => changes.role).length };
    });
    Object.assign(result, applied);
  }
  log(`Applied ${result.updated} standing/GPA updates.`);
  return result;
}
export async function standingCommand(work = runStudentStandingBackfill, { args = process.argv.slice(2) } = {}) {
  if (args.length > 1 || args.some((arg) => arg !== '--apply')) throw new Error('Only the optional --apply argument is supported');
  let uri;
  try { uri = dotenv.parse(await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'))).MONGO_URL; }
  catch { throw new Error('Could not read server/.env'); }
  if (!uri) throw new Error('MONGO_URL is missing from server/.env');
  try {
    try { await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 }); }
    catch { throw new Error('Could not connect to the configured database. No writes attempted.'); }
    return await work({ apply: args.includes('--apply') });
  } finally { await mongoose.disconnect(); }
}
export function reportStandingError(error) {
  console.error(error.status || error.constructor === Error ? error.message :
    `Standing command failed (${error.name ?? 'DatabaseError'}${error.code == null ? '' : `, code ${error.code}`}); resolve the database error and rerun`);
  process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) standingCommand().catch(reportStandingError);

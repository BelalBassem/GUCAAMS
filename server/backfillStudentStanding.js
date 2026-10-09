import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User, { STUDENT_ROLES } from './models/userModel.js';
import { standingChanges } from './config/studentStanding.js';
import { readStudentStanding, recalculateLockedStudentStanding } from './controllers/studentStandingService.js';
import { withAcademicRecordTransaction, lockStudentForAcademicRecords } from './controllers/academicRecordWriteService.js';

export async function runStudentStandingBackfill({ apply = false, log = console.log, asOf = new Date() } = {}) {
  const students = await User.find({ role: { $in: STUDENT_ROLES } }).sort({ _id: 1 }).lean();
  const changed = [];
  const result = { students: students.length, updated: 0, converted: 0, applied: apply };
  for (const student of students) {
    const standing = await readStudentStanding(student, null, { asOf });
    if (standing.standingConfigurationIssues.length) throw Object.assign(new Error(
      `Standing preflight failed for ${student.studentId ?? student._id}: ${standing.standingConfigurationIssues.join('; ')}`), { status: 409 });
    const changes = standingChanges(student, standing, { asOf });
    if (Object.keys(changes).length) changed.push(student);
    if (changes.role) result.converted += 1;
  }
  result.updated = changed.length;
  log(`Students: ${result.students}; standing/GPA updates: ${result.updated}; conversions to advising: ${result.converted}.`);
  if (!apply) { log('Preview only. Pass --apply to write the changes.'); return result; }
  if (changed.length) await withAcademicRecordTransaction(async (session) => {
    for (const snapshot of changed) {
      const student = await lockStudentForAcademicRecords(snapshot._id, session);
      const standing = await recalculateLockedStudentStanding(student, session, { asOf, trigger: 'BACKFILL' });
      if (standing.standingConfigurationIssues.length) throw Object.assign(new Error('Standing configuration changed after preflight; no changes committed'), { status: 409 });
    }
  });
  log(`Applied ${result.updated} standing/GPA updates.`);
  return result;
}
export async function standingCommand(work = runStudentStandingBackfill, { args = process.argv.slice(2) } = {}) {
  if (args.length > 1 || args.some((arg) => arg !== '--apply')) throw new Error('Only the optional --apply argument is supported');
  let uri;
  try { uri = dotenv.parse(await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '.env'))).MONGO_URL; }
  catch { throw new Error('Could not read server/.env'); }
  if (!uri) throw new Error('MONGO_URL is missing from server/.env');
  try {
    try { await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 }); }
    catch { throw new Error('Could not connect to the configured database. No writes attempted.'); }
    return await work({ apply: args.includes('--apply') });
  } finally { await mongoose.disconnect(); }
}
export function reportStandingError(error) {
  console.error(error.status || error.constructor === Error ? error.message : 'Standing command failed; resolve the database error and rerun');
  process.exitCode = 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) standingCommand().catch(reportStandingError);

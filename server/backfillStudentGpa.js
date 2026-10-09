import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User, { STUDENT_ROLES } from './models/userModel.js';
import { studentGpaChanges } from './config/studentGpa.js';
import {
  readStudentGpa, lockStudentForAcademicRecords,
  recalculateLockedStudentGpa, withAcademicRecordTransaction,
} from './controllers/academicRecordWriteService.js';

export async function runStudentGpaBackfill({ apply = false, log = console.log } = {}) {
  const students = await User.find({ role: { $in: STUDENT_ROLES } })
    .select('_id role gpa advisingReasons').sort({ _id: 1 }).lean();
  const changedStudents = [];
  let conversions = 0;
  // Preflight every eligible record before any writes, including reference/hour checks.
  for (const student of students) {
    const changes = studentGpaChanges(student, await readStudentGpa(student._id));
    if (Object.keys(changes).length) changedStudents.push(student);
    if (changes.role) conversions += 1;
  }
  const result = { students: students.length, updated: changedStudents.length, converted: conversions, applied: apply };
  log(`Students: ${result.students}; GPA/status updates: ${result.updated}; conversions to advising (PROBATION): ${result.converted}.`);
  if (!apply) {
    log('Preview only. Pass --apply to update stored student GPAs and probation classifications.');
    return result;
  }
  if (changedStudents.length) {
    const counts = await withAcademicRecordTransaction(async (session) => {
      const counts = { updated: 0, converted: 0 };
      for (const student of changedStudents) {
        const locked = await lockStudentForAcademicRecords(student._id, session);
        const updated = await recalculateLockedStudentGpa(locked, session);
        if (updated.gpa !== locked.gpa || updated.role !== locked.role) counts.updated += 1;
        if (updated.role !== locked.role) counts.converted += 1;
      }
      return counts;
    });
    Object.assign(result, counts);
  }
  log(`Applied ${result.updated} student GPA/status updates; converted ${result.converted} students to advising (PROBATION).`);
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--apply') || args.length > 1) throw new Error('Only the optional --apply argument is supported.');
  const serverDir = path.dirname(fileURLToPath(import.meta.url));
  let uri;
  try { uri = dotenv.parse(await readFile(path.join(serverDir, '.env'))).MONGO_URL; }
  catch { throw new Error('Could not read server/.env.'); }
  if (!uri) throw new Error('MONGO_URL is missing from server/.env.');
  try {
    try {
      await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    } catch { throw new Error('Could not connect using server/.env MONGO_URL. No GPA writes were attempted.'); }
    await runStudentGpaBackfill({ apply: args.includes('--apply') });
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    // Do not print driver errors which might include connection details.
    console.error(error.status || error.constructor === Error ? error.message
      : 'Student GPA backfill failed. The transaction did not commit; resolve the database error and rerun.');
    process.exitCode = 1;
  });
}

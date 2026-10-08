import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User, { closedAdvisorHistory } from './models/userModel.js';

// Demo values for the #52 filters on the data already in the database, so every advising student has the
// same format. No user is created and no field is added:
// - every active advising student without advisingReasons/pendingRequestTypes gets one of the patterns below
//   (in a fixed rotation); students that already have values keep them
// - every advisor without students gets one unassigned real student, assigned the same way #14 does it
//   (with an advisorHistory entry); accounts whose email contains "test" (teammates' tests) are never assigned
// Running it again changes nothing. Preview by default; pass --apply to write.

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(SERVER_DIR, '.env'), quiet: true });

const PATTERNS = [
  { advisingReasons: ['PROBATION'], pendingRequestTypes: ['SLOT_CHANGE'] },
  { advisingReasons: ['FAILED_COURSES', 'UNATTENDED_COURSES'], pendingRequestTypes: ['EXTRA_HOURS', 'EXIT_EXAM'] },
  { advisingReasons: ['UNDECLARED_MAJOR'], pendingRequestTypes: ['NONE'] },
  { advisingReasons: ['TRANSFER', 'PROBATION'], pendingRequestTypes: ['MANDATORY_COURSE_REMOVAL', 'SLOT_CHANGE'] },
  { advisingReasons: ['UNATTENDED_COURSES'], pendingRequestTypes: ['NONE'] },
  { advisingReasons: ['FAILED_COURSES'], pendingRequestTypes: ['NONE'] },
];
const isTestAccount = (user) => /test/i.test(user.email);

export async function runAdvisingFilterSeed({ apply = false } = {}) {
  const students = await User.find({ role: 'advising_student', isActive: { $ne: false } }).sort({ studentId: 1, email: 1 });
  const advisors = await User.find({ role: 'advisor', isActive: { $ne: false } }).sort({ email: 1 });
  const coordinator = await User.findOne({ role: 'coordinator', isActive: { $ne: false } }).sort({ email: 1 });
  if (!students.length) throw new Error('No active advising students found');

  // 1. Advising reasons and pending request types for every student that has none
  const missing = students.filter((s) => !s.advisingReasons?.length || !s.pendingRequestTypes?.length);
  const fills = missing.map((student, i) => ({ student, pattern: PATTERNS[i % PATTERNS.length] }));

  // 2. One unassigned real student for every advisor that has none
  const assignedCount = new Map(advisors.map((a) => [String(a._id), students.filter((s) => String(s.assignedAdvisor) === String(a._id)).length]));
  const free = students.filter((s) => !s.assignedAdvisor && !isTestAccount(s));
  const assignments = [];
  for (const advisor of advisors.filter((a) => assignedCount.get(String(a._id)) === 0)) {
    const student = free.shift();
    if (!student) break;
    assignments.push({ student, advisor });
  }
  if (assignments.length && !coordinator) throw new Error('Need an active coordinator to record as the one who assigned');

  console.log(`Database: ${mongoose.connection.db.databaseName}`);
  console.log(`Advising students: ${students.length} | already have reasons/request types: ${students.length - missing.length} | to fill: ${fills.length}`);
  for (const { student, pattern } of fills) {
    console.log(`  fill ${student.studentId} ${student.email}: reasons [${pattern.advisingReasons}], requests [${pattern.pendingRequestTypes}]`);
  }
  console.log(`Advisors: ${advisors.length} | without students: ${advisors.filter((a) => assignedCount.get(String(a._id)) === 0).length} | assignments to make: ${assignments.length}`);
  for (const { student, advisor } of assignments) console.log(`  assign ${student.studentId} ${student.email} -> ${advisor.email}`);
  if (!apply) {
    console.log('Preview only. Pass --apply to write the changes.');
    return { applied: false };
  }

  for (const { student, pattern } of fills) {
    // Through the model, so the schema's allowed values are enforced
    student.set(pattern);
    await student.save();
  }
  for (const { student, advisor } of assignments) {
    // Same single write as #14: pointer and history change together, only if still unassigned
    const now = new Date();
    await User.collection.updateOne({ _id: student._id, role: 'advising_student', assignedAdvisor: null }, [
      {
        $set: {
          advisorHistory: {
            $concatArrays: [
              closedAdvisorHistory(now, coordinator._id, 'reassigned'),
              [{ advisor: advisor._id, assignedAt: now, assignedBy: coordinator._id, endedAt: null }],
            ],
          },
          assignedAdvisor: advisor._id,
          updatedAt: now,
        },
      },
    ]);
  }
  console.log('Advising filter demo values written.');
  return { applied: true };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--apply')) throw new Error('Only the optional --apply argument is supported');
  const uri = process.env.MONGO_URL;
  if (!uri) throw new Error('MONGO_URL is not set');

  await mongoose.connect(uri);
  try {
    await runAdvisingFilterSeed({ apply: args.includes('--apply') });
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

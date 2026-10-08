import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User, { closedAdvisorHistory } from './models/userModel.js';
import Major from './models/majorModel.js';

// Demo values for the #52 filters (advisor, major, advising reason, schedule status, pending-request type)
// on the data that is already in the database. No user is created and no field is added: 6 existing
// advising students get a scheduleStatus, advisingReasons and pendingRequestTypes, and 4 of them are
// assigned to 2 existing advisors the same way #14 does it (with an advisorHistory entry).
// Students and advisors are picked in a fixed order, so running it again sets the same values.
// A student already assigned to someone else is left alone. Preview by default; pass --apply to write.

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(SERVER_DIR, '.env'), quiet: true });

const DMET = 'Digital Media Engineering and Technology';

// advisor: 'A' or 'B' (the first two advisors by email) or null (left unassigned)
const DEMO_ROWS = [
  { scheduleStatus: 'Draft', advisingReasons: ['PROBATION'], pendingRequestTypes: ['SLOT_CHANGE'], advisor: 'A' },
  { scheduleStatus: 'Ready for Student Review', advisingReasons: ['FAILED_COURSES', 'UNATTENDED_COURSES'], pendingRequestTypes: ['EXTRA_HOURS', 'EXIT_EXAM'], advisor: 'B' },
  { scheduleStatus: 'Not Started', advisingReasons: ['UNDECLARED_MAJOR'], pendingRequestTypes: ['NONE'], advisor: null },
  { scheduleStatus: 'Pending Approval', advisingReasons: ['TRANSFER', 'PROBATION'], pendingRequestTypes: ['MANDATORY_COURSE_REMOVAL', 'SLOT_CHANGE'], advisor: 'A' },
  { scheduleStatus: 'Processed', advisingReasons: ['UNATTENDED_COURSES'], pendingRequestTypes: ['NONE'], advisor: 'B' },
  { scheduleStatus: 'Reopened', advisingReasons: ['FAILED_COURSES'], pendingRequestTypes: ['NONE'], advisor: null },
];

// The students the rows apply to: ordered by student ID, with one DMET student in row 2 so both majors appear.
// Accounts whose email contains "test" belong to other teammates' tests and are never picked.
async function pickStudents() {
  const dmet = await Major.findOne({ name: DMET }).select('_id');
  const students = await User.find({ role: 'advising_student', isActive: { $ne: false }, email: { $not: /test/i } })
    .sort({ studentId: 1, email: 1 });
  const dmetStudent = students.find((s) => dmet && String(s.major) === String(dmet._id));
  const others = students.filter((s) => s !== dmetStudent);
  const picked = dmetStudent ? [others[0], dmetStudent, ...others.slice(1, 5)] : others.slice(0, 6);
  if (picked.length < DEMO_ROWS.length || picked.some((s) => !s)) {
    throw new Error(`Need at least ${DEMO_ROWS.length} active advising students; found ${students.length}`);
  }
  return picked;
}

export async function runAdvisingFilterSeed({ apply = false } = {}) {
  const students = await pickStudents();
  const advisors = await User.find({ role: 'advisor', isActive: { $ne: false } }).sort({ email: 1 }).limit(2);
  const coordinator = await User.findOne({ role: 'coordinator', isActive: { $ne: false } }).sort({ email: 1 });
  if (advisors.length < 2) throw new Error('Need at least 2 active advisors (role advisor)');
  if (!coordinator) throw new Error('Need an active coordinator to record as the one who assigned');
  const advisorFor = { A: advisors[0], B: advisors[1] };

  console.log(`Database: ${mongoose.connection.db.databaseName}`);
  console.log(`Advisor A: ${advisors[0].email} | Advisor B: ${advisors[1].email} | assigned by: ${coordinator.email}`);
  const plan = DEMO_ROWS.map((row, i) => {
    const student = students[i];
    const target = row.advisor ? advisorFor[row.advisor] : null;
    const current = student.assignedAdvisor ? String(student.assignedAdvisor) : null;
    let assignment = 'leave unassigned';
    if (target && current === String(target._id)) assignment = `already assigned to ${row.advisor}`;
    else if (target && current) assignment = 'SKIP assignment: already assigned to someone else';
    else if (target) assignment = `assign to ${row.advisor}`;
    else if (current) assignment = 'keeps its existing advisor';
    console.log(`  ${student.studentId} ${student.email}: ${row.scheduleStatus}, reasons [${row.advisingReasons}], requests [${row.pendingRequestTypes}], ${assignment}`);
    return { student, row, target, assign: assignment.startsWith('assign to') };
  });
  if (!apply) {
    console.log('Preview only. Pass --apply to write the changes.');
    return { applied: false };
  }

  for (const { student, row, target, assign } of plan) {
    // Through the model, so the schema's allowed values are enforced
    student.set({ scheduleStatus: row.scheduleStatus, advisingReasons: row.advisingReasons, pendingRequestTypes: row.pendingRequestTypes });
    await student.save();
    if (!assign) continue;
    // Same single write as #14: pointer and history change together, only if still unassigned
    const now = new Date();
    await User.collection.updateOne({ _id: student._id, role: 'advising_student', assignedAdvisor: null }, [
      {
        $set: {
          advisorHistory: {
            $concatArrays: [
              closedAdvisorHistory(now, coordinator._id, 'reassigned'),
              [{ advisor: target._id, assignedAt: now, assignedBy: coordinator._id, endedAt: null }],
            ],
          },
          assignedAdvisor: target._id,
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

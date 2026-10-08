import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User from './models/userModel.js';
import Major from './models/majorModel.js';

// Controlled test data so every #52 filter (advisor, major, advising reason, schedule status and
// pending-request type) can be demonstrated. Only the users listed here are touched; running it again
// sets the same values. Preview by default; pass --apply to write.
//
// Advisor membership and assignments are not written here: they go through the real endpoints after
// seeding, as the coordinator:
//   POST /api/advisors { "email": "acl.test.advisor@guc.edu.eg" }                      (#11)
//   PUT  /api/advising-students/<student _id>/advisor { "advisorId": "<advisor _id>" }   (#14)
// using ADVISOR in the rows below (omar = omar.azar@guc.edu.eg, test = the test advisor, none = unassigned).

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(SERVER_DIR, '.env'), quiet: true });

const TEST_PASSWORD = 'Test@1234';
const CS = 'Computer Science and Engineering';
const DMET = 'Digital Media Engineering and Technology';

// Created as an ordinary staff member; adding it through #11 (below) makes it an advisor
export const TEST_ADVISOR = { fullName: 'ACL Test Advisor', email: 'acl.test.advisor@guc.edu.eg', role: 'staff' };

// ADVISOR column: who the student should be assigned to through #14 after seeding
export const TEST_STUDENTS = [
  { n: 1, major: CS, semester: 7, standing: 'Probation', scheduleStatus: 'Draft', advisingReasons: ['PROBATION'], pendingRequestTypes: ['SLOT_CHANGE'], ADVISOR: 'omar' },
  { n: 2, major: DMET, semester: 6, standing: 'Good Standing', scheduleStatus: 'Ready for Student Review', advisingReasons: ['FAILED_COURSES', 'UNATTENDED_COURSES'], pendingRequestTypes: ['EXTRA_HOURS', 'EXIT_EXAM'], ADVISOR: 'test' },
  { n: 3, major: CS, semester: 5, standing: 'Good Standing', scheduleStatus: 'Not Started', advisingReasons: ['UNDECLARED_MAJOR'], pendingRequestTypes: ['NONE'], ADVISOR: 'none' },
  { n: 4, major: DMET, semester: 8, standing: 'Probation', scheduleStatus: 'Pending Approval', advisingReasons: ['TRANSFER', 'PROBATION'], pendingRequestTypes: ['MANDATORY_COURSE_REMOVAL', 'SLOT_CHANGE'], ADVISOR: 'omar' },
  { n: 5, major: CS, semester: 9, standing: 'Good Standing', scheduleStatus: 'Processed', advisingReasons: ['UNATTENDED_COURSES'], pendingRequestTypes: ['NONE'], ADVISOR: 'test' },
].map((row) => ({
  ...row,
  fullName: `ACL Test Advising ${row.n}`,
  email: `acl.test.advising.${row.n}@student.guc.edu.eg`,
  studentId: `58-9000${row.n}`,
}));

// Existing advising students: only the two #52 fields are set, consistent with their stored standing
export const EXISTING_STUDENTS = [
  { email: 'ahmed.hosny@student.guc.edu.eg', advisingReasons: ['PROBATION'], pendingRequestTypes: ['NONE'] },
  { email: 'menna@student.guc.edu.eg', advisingReasons: ['FAILED_COURSES', 'UNATTENDED_COURSES'], pendingRequestTypes: ['NONE'] },
];

export async function runAdvisingFilterSeed({ apply = false } = {}) {
  const majors = await Major.find({ name: { $in: [CS, DMET] } }).select('name');
  const majorIds = new Map(majors.map((major) => [major.name, major._id]));
  if (majorIds.size !== 2) throw new Error('Both CS and DMET majors must exist; run the course/major seed first');

  // Preflight: refuse to touch a user who is not one of ours
  const problems = [];
  const testAdvisor = await User.findOne({ email: TEST_ADVISOR.email });
  if (testAdvisor && !['staff', 'advisor'].includes(testAdvisor.role)) problems.push(`${TEST_ADVISOR.email} exists with role ${testAdvisor.role}`);
  for (const row of TEST_STUDENTS) {
    const byEmail = await User.findOne({ email: row.email });
    if (byEmail && byEmail.role !== 'advising_student') problems.push(`${row.email} exists with role ${byEmail.role}`);
    const byStudentId = await User.findOne({ studentId: row.studentId, email: { $ne: row.email } });
    if (byStudentId) problems.push(`Student ID ${row.studentId} already belongs to ${byStudentId.email}`);
  }
  for (const row of EXISTING_STUDENTS) {
    const user = await User.findOne({ email: row.email });
    if (!user) problems.push(`${row.email} does not exist`);
    else if (user.role !== 'advising_student') problems.push(`${row.email} is not an advising student`);
  }
  if (problems.length) {
    for (const problem of problems) console.error(`  ${problem}`);
    throw new Error('Preflight failed; no database changes were made');
  }

  console.log(`Database: ${mongoose.connection.db.databaseName}`);
  console.log(`${testAdvisor ? 'Update' : 'Create'} ${TEST_ADVISOR.email}`);
  for (const row of TEST_STUDENTS) {
    const exists = await User.exists({ email: row.email });
    console.log(`${exists ? 'Update' : 'Create'} ${row.email} (${row.studentId}): ${row.major}, ${row.scheduleStatus}, reasons [${row.advisingReasons}], requests [${row.pendingRequestTypes}], advisor: ${row.ADVISOR}`);
  }
  for (const row of EXISTING_STUDENTS) {
    console.log(`Set ${row.email}: reasons [${row.advisingReasons}], requests [${row.pendingRequestTypes}]`);
  }
  if (!apply) {
    console.log('Preview only. Pass --apply to write the changes.');
    return { applied: false };
  }

  // Creating through the model hashes the password and runs every schema check
  if (!testAdvisor) await User.create({ ...TEST_ADVISOR, password: TEST_PASSWORD });
  for (const row of TEST_STUDENTS) {
    const fields = {
      fullName: row.fullName,
      role: 'advising_student',
      studentId: row.studentId,
      major: majorIds.get(row.major),
      currentSemester: row.semester,
      academicStanding: row.standing,
      scheduleStatus: row.scheduleStatus,
      advisingReasons: row.advisingReasons,
      pendingRequestTypes: row.pendingRequestTypes,
    };
    const user = await User.findOne({ email: row.email });
    if (user) {
      user.set(fields);
      await user.save();
    } else {
      await User.create({ ...fields, email: row.email, password: TEST_PASSWORD });
    }
  }
  for (const row of EXISTING_STUDENTS) {
    const user = await User.findOne({ email: row.email });
    user.set({ advisingReasons: row.advisingReasons, pendingRequestTypes: row.pendingRequestTypes });
    await user.save();
  }
  console.log('Advising filter test data written.');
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

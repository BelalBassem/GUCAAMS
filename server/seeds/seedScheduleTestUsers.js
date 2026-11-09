import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User, { STUDENT_EMAIL_DOMAIN } from '../models/userModel.js';
import { normalizeAcademicName, TEACHING_MAJOR_NAMES } from '../config/teachingMajors.js';

export const SCHEDULE_TEST_PASSWORD = 'Test@1234';
export const SCHEDULE_TEST_COUNTS = Object.freeze({ normal_student: 36, advising_student: 4 });
export const SCHEDULE_TEST_SEMESTER_PREFIXES = Object.freeze({ 1: '70', 3: '67', 5: '64', 7: '61', 9: '58' });

class SeedError extends Error {}

const emailOf = (user) => String(user.email).trim().toLowerCase();
const idOf = (value) => String(value?._id ?? value);
const seedRows = Object.freeze(Object.entries(SCHEDULE_TEST_SEMESTER_PREFIXES).flatMap(([rawSemester, studentIdPrefix]) => {
  const semester = Number(rawSemester);
  const semesterLabel = semester === 7 ? '' : `.s${String(semester).padStart(2, '0')}`;
  const label = semester === 7 ? '' : ` S${semester}`;
  return [
    ...Array.from({ length: SCHEDULE_TEST_COUNTS.normal_student }, (_, index) => {
      const number = String(index + 1).padStart(2, '0');
      return {
        fullName: `Schedule Test${label} Normal ${number}`,
        email: `schedule.test${semesterLabel}.normal.${number}${STUDENT_EMAIL_DOMAIN}`,
        role: 'normal_student', semester, studentIdPrefix,
      };
    }),
    ...Array.from({ length: SCHEDULE_TEST_COUNTS.advising_student }, (_, index) => {
      const number = String(index + 1).padStart(2, '0');
      return {
        fullName: `Schedule Test${label} Advising ${number}`,
        email: `schedule.test${semesterLabel}.advising.${number}${STUDENT_EMAIL_DOMAIN}`,
        role: 'advising_student', semester, studentIdPrefix,
      };
    }),
  ];
}));

function resolveCsenMajor(majorRecords) {
  const wanted = normalizeAcademicName(TEACHING_MAJOR_NAMES.CSEN);
  const matches = majorRecords.filter((major) => normalizeAcademicName(major.name) === wanted);
  if (matches.length !== 1) {
    throw new SeedError(`CSEN major is ${matches.length ? 'ambiguous' : 'missing'} in the Major collection. No users were written.`);
  }
  return matches[0];
}

function initialStudentId(email, prefix) {
  const suffix = 1000 + (createHash('sha256').update(email).digest().readUInt32BE(0) % 9000);
  return `${prefix}-${suffix}`;
}

export function buildScheduleTestUsers(majorRecords, existingUsers = []) {
  const major = resolveCsenMajor(majorRecords);
  const existingByEmail = new Map(existingUsers.map((user) => [emailOf(user), user]));
  const owners = new Map(existingUsers.filter((user) => user.studentId)
    .map((user) => [user.studentId, emailOf(user)]));
  const assigned = new Set();

  return seedRows.map((seed) => {
    const existing = existingByEmail.get(seed.email);
    const prefix = seed.studentIdPrefix;
    let studentId = existing?.studentId && new RegExp(`^${prefix}-\\d{4}$`).test(existing.studentId)
      ? existing.studentId : initialStudentId(seed.email, prefix);
    const startingSuffix = Number(studentId.slice(3));
    let attempts = 0;
    while (assigned.has(studentId) || (owners.has(studentId) && owners.get(studentId) !== seed.email)) {
      if (++attempts >= 9000) throw new SeedError(`No unused ${prefix}-#### student ID is available. No users were written.`);
      const suffix = 1000 + ((startingSuffix - 1000 + attempts + 9000) % 9000);
      studentId = `${prefix}-${suffix}`;
    }
    assigned.add(studentId);
    return {
      ...seed,
      isActive: true,
      studentId,
      major: major._id,
      currentSemester: seed.semester,
    };
  });
}

export function preflightScheduleTestUsers(rows, existingUsers) {
  const existingByEmail = new Map(existingUsers.map((user) => [emailOf(user), user]));
  const owners = new Map(existingUsers.filter((user) => user.studentId)
    .map((user) => [user.studentId, emailOf(user)]));
  const emails = new Set();
  const studentIds = new Set();
  for (const row of rows) {
    const existing = existingByEmail.get(row.email);
    if (existing && existing.role !== row.role && !(row.role === 'normal_student' && existing.role === 'advising_student')) {
      throw new SeedError(`${row.email} already belongs to a different role. No users were written.`);
    }
    if (emails.has(row.email)) throw new SeedError(`Duplicate seed email ${row.email}. No users were written.`);
    if (studentIds.has(row.studentId) || (owners.has(row.studentId) && owners.get(row.studentId) !== row.email)) {
      throw new SeedError(`Student ID ${row.studentId} is already taken. No users were written.`);
    }
    emails.add(row.email);
    studentIds.add(row.studentId);
  }
}

export async function runScheduleTestUserSeed({
  UserModel = User,
  readMajors = () => mongoose.connection.db.collection('majors').find({}, { projection: { _id: 1, name: 1 } }).toArray(),
  log = console.log,
} = {}) {
  if (UserModel.collection.name !== 'users') throw new SeedError('Refusing to write outside the users collection.');
  const majorRecords = await readMajors();
  const existingUsers = await UserModel.find({}).select('+password +tokenVersion');
  const rows = buildScheduleTestUsers(majorRecords, existingUsers);
  preflightScheduleTestUsers(rows, existingUsers);
  const byEmail = new Map(existingUsers.map((user) => [emailOf(user), user]));
  const documents = [];

  // Validate the complete seed before creating indexes or saving any account.
  for (const row of rows) {
    const existing = byEmail.get(row.email);
    const user = existing ?? new UserModel({ ...row, password: SCHEDULE_TEST_PASSWORD });
    if (existing) {
      user.set({ ...row, role: existing.role === 'advising_student' && row.role === 'normal_student' ? existing.role : row.role });
      if (!await user.comparePassword(SCHEDULE_TEST_PASSWORD)) {
        user.password = SCHEDULE_TEST_PASSWORD;
        user.tokenVersion = (user.tokenVersion ?? 0) + 1;
      }
    }
    // Preserve advisor links/history on reruns.
    await user.validate();
    documents.push(user);
  }

  await UserModel.createIndexes();
  const result = { created: 0, updated: 0, unchanged: 0, total: documents.length };
  for (const user of documents) {
    if (!user.isNew && !user.isModified()) {
      result.unchanged += 1;
      continue;
    }
    const action = user.isNew ? 'created' : 'updated';
    await user.save(); // The User save hook hashes the shared password.
    result[action] += 1;
  }

  log(`Schedule test users: ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged (${result.total} total).`);
  for (const user of documents) log(`${user.role}: ${user.fullName} <${user.email}> | ${user.studentId} | semester ${user.currentSemester} | CSEN`);
  return result;
}

async function main() {
  if (process.argv.length > 2) throw new SeedError('This command does not accept arguments.');
  const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let uri;
  try { uri = dotenv.parse(await readFile(path.join(serverDir, '.env'))).MONGO_URL; }
  catch { throw new SeedError('Could not read server/.env.'); }
  if (!uri) throw new SeedError('MONGO_URL is missing from server/.env.');

  try {
    try {
      await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    } catch {
      throw new SeedError('Could not connect using server/.env MONGO_URL. No seed writes were attempted.');
    }
    console.log(`Database: ${mongoose.connection.db.databaseName}`);
    await runScheduleTestUserSeed();
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof SeedError ? error.message
      : 'Schedule test user seeding failed. Some users may already have been saved; rerun after resolving the account or database error.');
    process.exitCode = 1;
  });
}

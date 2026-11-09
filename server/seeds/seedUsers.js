import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User, { STUDENT_ROLES, STUDENT_EMAIL_DOMAIN, STAFF_EMAIL_DOMAIN } from '../models/userModel.js';
import { TEACHING_ROLES, resolveTeachingMajors, teachingMajorCode } from '../config/teachingMajors.js';

// Run manually: cd server && npm run seed:users
// Only User.save() and users indexes write to MongoDB. Majors are read directly
// without registering a Major model or triggering another collection's indexes.
export const SEED_PASSWORD = 'Test@1234';
// Current cohort is 70 in semester 1; each earlier cohort is two semesters ahead.
export const COHORT_SEMESTERS = Object.freeze({ '58': 9, '61': 7, '64': 5, '67': 3, '70': 1 });
export const STUDENT_ID_PREFIXES = Object.freeze(Object.keys(COHORT_SEMESTERS));
// Preserve the original rotation so only former 55-cohort students change IDs.
const ORIGINAL_PREFIXES = ['55', ...STUDENT_ID_PREFIXES];
const REPLACEMENT_PREFIXES = ['58', '61', '64'];
const ADVISING_OLDER_COHORTS = [
  { prefix: '55', semester: 11 },
  { prefix: '52', semester: 13 },
  { prefix: '49', semester: 15 },
];
export const SEED_NAMES = Object.freeze({
  normal_student: [
    'Ahmed Hosny', 'Omar Hassan', 'Youssef Khaled', 'Adam Mostafa', 'Ali Tarek',
    'Karim Adel', 'Malek Ibrahim', 'Hamza Nabil', 'Ziad Sherif', 'Seif Wael',
    'Amr Samir', 'Hassan Hany', 'Mohamed Ashraf', 'Mostafa Essam', 'Mahmoud Fathy',
    'Osama Farid', 'Khaled Raouf', 'Tarek Mazen', 'Ibrahim Saad', 'Nour Ehab',
    'Sara Mahmoud', 'Salma Hossam', 'Mariam Fawzy', 'Hana Yasser', 'Laila Sameh',
    'Farah Ayman', 'Yasmin Alaa', 'Dina Magdy', 'Reem Walid', 'Habiba Ramy',
  ],
  advising_student: [
    'Diaa ElAwady', 'Menna Osama', 'Shahd Reda', 'Rawan Emad', 'Jana Atef',
    'Adham Medhat', 'Basel Galal', 'Fares Hazem', 'Mazen Salah', 'Nader Anwar',
  ],
  staff: [
    'Hisham Fouad', 'Walid Saber', 'Ashraf Lotfy', 'Sameh Naguib', 'Magdy Kamel',
    'Doaa Shaker', 'Tamer El Gayar', 'Eman Helmy', 'Noha Zakaria', 'Manal Tawfik',
  ],
  advisor: ['Samer Amin', 'Dallal Abdelaziz', 'Hesham Soliman', 'Lobna Osman', 'Sherif Younis'],
  coordinator: ['Marwa Ezzat', 'Ayman Mohsen'],
  administrator: ['Mohamed Goudat'],
});

class SeedError extends Error {}
const idOf = (value) => String(value?._id ?? value);
const emailOf = (value) => value.trim().toLowerCase();
const hashNumber = (value) => createHash('sha256').update(value).digest().readUInt32BE(0);

function requiredTeachingMajors(records) {
  try { return resolveTeachingMajors(records); }
  catch (error) { throw new SeedError(error.message); }
}

export function buildTeachingMajorAssignments(majorRecords, seedRows, existingUsers = []) {
  const majors = requiredTeachingMajors(majorRecords);
  // Seed roster order stays fixed, then extra accounts follow in email order.
  // This gives 13 CSEN / 4 DMET for the 17 seed accounts, regardless of extras.
  const accounts = new Map(seedRows.filter((row) => TEACHING_ROLES.includes(row.role))
    .map((row) => [emailOf(row.email), row]));
  for (const user of [...existingUsers].sort((a, b) => emailOf(a.email).localeCompare(emailOf(b.email)))) {
    if (TEACHING_ROLES.includes(user.role) && !accounts.has(emailOf(user.email))) accounts.set(emailOf(user.email), user);
  }
  return new Map([...accounts.keys()].map((email, index) => [email, majors[index % 4 === 3 ? 'DMET' : 'CSEN']._id]));
}

function allocateStudentIds(rows, existingByEmail, existingUsers) {
  // Reserve even IDs whose owners will move to another cohort. This prevents
  // transient unique-index conflicts while accounts are saved one at a time.
  const owners = new Map(existingUsers.filter((user) => user.studentId)
    .map((user) => [user.studentId, emailOf(user.email)]));
  const assigned = new Set();
  for (const row of rows) {
    if (!row.studentId) continue;
    const prefix = row.studentId.split('-')[0];
    const current = existingByEmail.get(row.email)?.studentId;
    if (current && new RegExp(`^${prefix}-\\d{4}$`).test(current)) row.studentId = current;
    let suffix = Number(row.studentId.split('-')[1]);
    let attempts = 0;
    while (assigned.has(row.studentId) || (owners.has(row.studentId) && owners.get(row.studentId) !== row.email)) {
      if (++attempts >= 9000) throw new SeedError(`No available four-digit student ID for cohort ${prefix}. No users were written.`);
      suffix = 1000 + (suffix - 1000 + 1 + 9000) % 9000;
      row.studentId = `${prefix}-${suffix}`;
    }
    assigned.add(row.studentId);
  }
}

export function buildSeedUsers(majorRecords, existingUsers = []) {
  if (!majorRecords.length) throw new SeedError('No existing majors were found. No users were written.');
  requiredTeachingMajors(majorRecords);
  const majors = [...majorRecords].sort((a, b) => idOf(a).localeCompare(idOf(b)));
  const majorIds = new Set(majors.map(idOf));
  const existingByEmail = new Map(existingUsers.map((user) => [emailOf(user.email), user]));
  const studentIds = new Set();
  let studentIndex = 0;
  const rows = Object.entries(SEED_NAMES).flatMap(([role, names]) => names.map((fullName) => {
    const student = STUDENT_ROLES.includes(role);
    const email = `${fullName.toLowerCase().replaceAll(' ', '.')}${student ? STUDENT_EMAIL_DOMAIN : STAFF_EMAIL_DOMAIN}`;
    const row = { fullName, email, role, isActive: true };
    if (student) {
      const prefix = ORIGINAL_PREFIXES[studentIndex++ % ORIGINAL_PREFIXES.length];
      let suffix = 1000 + hashNumber(`${email}:studentId`) % 9000;
      while (studentIds.has(`${prefix}-${suffix}`)) suffix = 1000 + (suffix - 1000 + 1) % 9000;
      row.studentId = `${prefix}-${suffix}`;
      studentIds.add(row.studentId);
      const existingMajor = existingByEmail.get(email)?.major;
      row.major = existingMajor && majorIds.has(idOf(existingMajor))
        ? majors.find((major) => idOf(major) === idOf(existingMajor))._id
        : majors[hashNumber(`${email}:major`) % majors.length]._id;
      row.currentSemester = COHORT_SEMESTERS[prefix];
    }
    return row;
  }));
  let replacementIndex = 0;
  for (const row of rows) {
    if (!row.studentId?.startsWith('55-')) continue;
    const prefix = REPLACEMENT_PREFIXES[replacementIndex++ % REPLACEMENT_PREFIXES.length];
    let suffix = Number(row.studentId.split('-')[1]);
    // Reserve all original IDs first, including students later in the roster.
    while (studentIds.has(`${prefix}-${suffix}`)) suffix = 1000 + (suffix - 1000 + 1) % 9000;
    row.studentId = `${prefix}-${suffix}`;
    studentIds.add(row.studentId);
    row.currentSemester = COHORT_SEMESTERS[prefix];
  }
  // Three advising students illustrate older cohorts; normal students keep
  // the regular cohort rules. Their elapsed semesters continue past ten.
  const advisingRows = rows.filter((row) => row.role === 'advising_student');
  for (const [index, { prefix, semester }] of ADVISING_OLDER_COHORTS.entries()) {
    const row = advisingRows[index];
    if (!row) continue;
    row.studentId = `${prefix}-${row.studentId.split('-')[1]}`;
    row.currentSemester = semester;
  }
  allocateStudentIds(rows, existingByEmail, existingUsers);
  const assignments = buildTeachingMajorAssignments(majorRecords, rows, existingUsers);
  for (const row of rows) if (TEACHING_ROLES.includes(row.role)) row.teachingMajor = assignments.get(row.email);
  return rows;
}

export function preflightSeedUsers(rows, existingUsers) {
  const byEmail = new Map(existingUsers.map((user) => [emailOf(user.email), user]));
  const problems = [];
  for (const row of rows) {
    const existing = byEmail.get(row.email);
    if (existing && existing.role !== row.role && !(row.role === 'normal_student' && existing.role === 'advising_student')) problems.push(`${row.email} already has role ${existing.role}; expected ${row.role}.`);
    if (row.studentId && existingUsers.some((user) => user.studentId === row.studentId && emailOf(user.email) !== row.email)) {
      problems.push(`Student ID ${row.studentId} already belongs to another account.`);
    }
  }
  if (problems.length) throw new SeedError(`Preflight failed; no users were written.\n${problems.join('\n')}`);
}

export async function runUserSeed({
  UserModel = User,
  readMajors = () => mongoose.connection.db.collection('majors').find({}, { projection: { _id: 1, name: 1 } }).toArray(),
  log = console.log,
} = {}) {
  if (UserModel.collection.name !== 'users') throw new SeedError('Refusing to write outside the users collection.');
  const majors = await readMajors();
  // Fail before even querying users when the prerequisite is absent.
  if (!majors.length) throw new SeedError('No existing majors were found. No users were written.');
  requiredTeachingMajors(majors);
  const existingUsers = await UserModel.find({}).select('+password +tokenVersion');
  const rows = buildSeedUsers(majors, existingUsers);
  preflightSeedUsers(rows, existingUsers);
  const byEmail = new Map(existingUsers.map((user) => [emailOf(user.email), user]));
  const documents = [];
  // Validate the entire batch before creating indexes or saving any account.
  for (const row of rows) {
    const existing = byEmail.get(row.email);
    const user = existing ?? new UserModel({ ...row, password: SEED_PASSWORD });
    if (existing) {
      user.set({ ...row, role: existing.role === 'advising_student' && row.role === 'normal_student' ? existing.role : row.role });
      if (!await user.comparePassword(SEED_PASSWORD)) {
        user.password = SEED_PASSWORD; // Existing pre-save hook hashes this once.
        user.tokenVersion = (user.tokenVersion ?? 0) + 1;
      }
    }
    // Preserve advisor links/history on reruns, including converted students.
    await user.validate();
    documents.push(user);
  }

  const seedEmails = new Set(rows.map((row) => row.email));
  const assignments = buildTeachingMajorAssignments(majors, rows, existingUsers);
  for (const user of existingUsers) {
    if (seedEmails.has(emailOf(user.email)) || !TEACHING_ROLES.includes(user.role)) continue;
    // For non-seed accounts, change only teachingMajor, including inactive users.
    user.teachingMajor = assignments.get(emailOf(user.email));
    await user.validate();
    documents.push(user);
  }

  // Explicit index work is restricted to users; connection auto-indexing is off.
  await UserModel.createIndexes();
  const result = { created: 0, updated: 0, unchanged: 0, total: documents.length };
  for (const user of documents) {
    if (!user.isNew && !user.isModified()) { result.unchanged += 1; continue; }
    const action = user.isNew ? 'created' : 'updated';
    await user.save(); // Do not use insertMany/upsert: they bypass password save hooks.
    result[action] += 1;
  }
  log(`Users: ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged (${result.total} accounts).`);
  for (const user of documents) {
    const major = majors.find((record) => idOf(record) === idOf(user.teachingMajor));
    log(`${user.role}: ${user.fullName} <${user.email}>${user.studentId ? ` | ${user.studentId} | semester ${user.currentSemester}` : ''}${major ? ` | teaches ${teachingMajorCode(major)}` : ''}`);
  }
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
      // No URI rewriting or database override. No other model is registered.
      await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    } catch {
      throw new SeedError('Could not connect using server/.env MONGO_URL. No seed writes were attempted.');
    }
    console.log(`Database: ${mongoose.connection.db.databaseName}`);
    await runUserSeed();
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    // Driver errors can contain connection details or document values. Do not log them.
    console.error(error instanceof SeedError ? error.message
      : 'User seeding failed. Some users may already have been saved; resolve the database/schema error and rerun the command.');
    process.exitCode = 1;
  });
}

import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(SERVER_DIR, '.env') });

const STUDENT_ROLES = ['normal_student', 'advising_student'];
const ALIASES = new Map([
  ['cs', 'computer science and engineering'],
  ['csen', 'computer science and engineering'],
  ['dmet', 'digital media engineering and technology'],
]);

const isBsonObjectId = (value) => value?._bsontype === 'ObjectId';
const idString = (value) => (value == null ? '' : String(value));

export function normalizeMajorName(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ');
}

export function planStudentMajorReferences(studentUsers, majorRecords) {
  const majorsById = new Map(majorRecords.map((major) => [idString(major._id), major]));
  const majorsByName = new Map();

  for (const major of majorRecords) {
    const key = normalizeMajorName(major.name);
    const matches = majorsByName.get(key) ?? [];
    matches.push(major);
    majorsByName.set(key, matches);
  }

  const updates = [];
  const issues = [];
  let alreadyReferenced = 0;

  for (const user of studentUsers) {
    const value = user.major;
    let target;

    if (isBsonObjectId(value)) {
      target = majorsById.get(idString(value));
      if (!target) {
        issues.push({ userId: idString(user._id), value: idString(value), reason: 'Major reference does not exist' });
        continue;
      }
      alreadyReferenced += 1;
      continue;
    }

    if (typeof value !== 'string' || !value.trim()) {
      issues.push({ userId: idString(user._id), value: value ?? null, reason: 'Student major is missing or is not a string/reference' });
      continue;
    }

    // A previous manual conversion may have stored the ObjectId as a string.
    target = majorsById.get(value.trim());
    if (!target) {
      const normalized = normalizeMajorName(value);
      const key = ALIASES.get(normalized) ?? normalized;
      const matches = majorsByName.get(key) ?? [];
      if (matches.length !== 1) {
        issues.push({
          userId: idString(user._id),
          value,
          reason: matches.length ? 'Major name is ambiguous' : 'Major name does not match the catalogue',
        });
        continue;
      }
      [target] = matches;
    }

    updates.push({ userId: user._id, oldValue: value, majorId: target._id, majorName: target.name });
  }

  return { updates, issues, alreadyReferenced };
}

async function studentRows(db) {
  return db.collection('users')
    .find({ role: { $in: STUDENT_ROLES } }, { projection: { _id: 1, role: 1, major: 1 } })
    .toArray();
}

async function majorRows(db) {
  return db.collection('majors')
    .find({}, { projection: { _id: 1, name: 1 } })
    .toArray();
}

async function courseRowsWithSeasons(db) {
  return db.collection('courses')
    .find({ offeringSeasons: { $exists: true } }, { projection: { _id: 1, offeringSeasons: 1 } })
    .toArray();
}

async function createRollbackSnapshot(db, users, courses) {
  const snapshot = {
    database: db.databaseName,
    createdAt: new Date().toISOString(),
    studentMajors: users.map((user) => ({
      _id: idString(user._id),
      role: user.role,
      majorType: isBsonObjectId(user.major) ? 'objectId' : typeof user.major,
      major: user.major ?? null,
    })),
    courseOfferingSeasons: courses.map((course) => ({
      _id: idString(course._id),
      offeringSeasons: course.offeringSeasons,
    })),
  };
  const filename = `acl-major-reference-backup-${db.databaseName}-${Date.now()}.json`;
  const filepath = path.join(os.tmpdir(), filename);
  await writeFile(filepath, JSON.stringify(snapshot, null, 2), { mode: 0o600, flag: 'wx' });
  return filepath;
}

async function applyStudentMajorUpdates(db, updates, coursesWithSeasons, session) {
  const users = db.collection('users');
  const courses = db.collection('courses');
  const operations = updates.map(({ userId, oldValue, majorId }) => ({
    updateOne: {
      filter: { _id: userId, major: oldValue },
      update: { $set: { major: majorId } },
    },
  }));

  const userResult = operations.length
    ? await users.bulkWrite(operations, { session, ordered: true })
    : { matchedCount: 0, modifiedCount: 0 };

  if (userResult.matchedCount !== operations.length) {
    throw new Error('A student record changed during migration; transaction rolled back');
  }

  const courseResult = await courses.updateMany(
    { offeringSeasons: { $exists: true } },
    { $unset: { offeringSeasons: '' } },
    { session },
  );

  return {
    studentsMatched: userResult.matchedCount,
    studentsUpdated: userResult.modifiedCount,
    coursesMatched: courseResult.matchedCount,
    coursesUpdated: courseResult.modifiedCount,
  };
}

export async function runStudentMajorReferenceSeed(db, { apply = false } = {}) {
  const [users, majors, coursesWithSeasons] = await Promise.all([
    studentRows(db),
    majorRows(db),
    courseRowsWithSeasons(db),
  ]);
  const plan = planStudentMajorReferences(users, majors);

  console.log(`Database: ${db.databaseName}`);
  console.log(`Student users: ${users.length}; already referenced: ${plan.alreadyReferenced}; to convert: ${plan.updates.length}`);
  console.log(`Course records containing offeringSeasons: ${coursesWithSeasons.length}`);

  if (plan.updates.length) {
    const summary = new Map();
    for (const update of plan.updates) {
      const key = `${update.oldValue} -> ${update.majorName}`;
      summary.set(key, (summary.get(key) ?? 0) + 1);
    }
    for (const [mapping, count] of summary) console.log(`  ${mapping}: ${count}`);
  }

  if (plan.issues.length) {
    for (const issue of plan.issues) {
      console.error(`  User ${issue.userId}: ${issue.reason} (${String(issue.value)})`);
    }
    throw new Error('Preflight failed; no database changes were made');
  }

  if (!apply) {
    console.log('Preview only. Pass --apply to write the changes.');
    return { ...plan, coursesWithSeasons: coursesWithSeasons.length, applied: false };
  }

  const backupPath = await createRollbackSnapshot(db, users, coursesWithSeasons);
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      result = await applyStudentMajorUpdates(db, plan.updates, coursesWithSeasons, session);
    });
  } finally {
    await session.endSession();
  }

  const [verifiedUsers, verifiedCourses] = await Promise.all([
    studentRows(db),
    courseRowsWithSeasons(db),
  ]);
  const verification = planStudentMajorReferences(verifiedUsers, majors);
  if (verification.updates.length || verification.issues.length || verifiedCourses.length) {
    throw new Error('Post-migration verification failed; inspect the rollback snapshot before retrying');
  }

  console.log(`Updated ${result.studentsUpdated} student major references and removed the field from ${result.coursesUpdated} courses.`);
  console.log(`Rollback snapshot: ${backupPath}`);
  console.log('Post-migration verification passed.');
  return { ...plan, ...result, coursesWithSeasons: coursesWithSeasons.length, backupPath, applied: true };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--apply')) throw new Error('Only the optional --apply argument is supported');
  const apply = args.includes('--apply');
  const uri = process.env.MONGO_URL;
  if (!uri) throw new Error('MONGO_URL is not set');

  await mongoose.connect(uri, { autoIndex: false, autoCreate: false });
  try {
    await runStudentMajorReferenceSeed(mongoose.connection.db, { apply });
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

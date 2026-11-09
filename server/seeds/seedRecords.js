import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import AcademicRecord from '../models/academicRecordModel.js';
import AcademicTerm from '../models/termModel.js';
import Course from '../models/courseModel.js';
import User from '../models/userModel.js';
import { GERMAN_GRADE_TENTHS, academicStandingForGpa } from '../config/studentGpa.js';
import { lockStudentForAcademicRecords, recalculateLockedStudentGpa, withAcademicRecordTransaction } from '../controllers/academicRecordWriteService.js';

export const RECORD_TERM_NAMES = Object.freeze([
  'Winter 2022', 'Spring 2023', 'Winter 2023',
  'Spring 2024', 'Winter 2024', 'Spring 2025',
  'Winter 2025', 'Spring 2026', 'Winter 2026',
]);

// German numeric grades in tenths, so GPA comparisons use exact integers.
export const GRADE_TENTHS = Object.freeze(Object.fromEntries(
  Object.entries(GERMAN_GRADE_TENTHS).filter(([, value]) => value < 50),
));
const GRADE_LABELS = Object.freeze(Object.keys(GRADE_TENTHS));
const CURRENT_TERM = RECORD_TERM_NAMES.at(-1);
const TERM_DATE_FIELDS = Object.freeze([
  'termStart', 'termEnd', 'teachingStart', 'teachingEnd',
  'advisingStart', 'advisingEnd', 'scheduleSwapStart', 'scheduleSwapEnd',
]);
const WINDOW_PAIRS = Object.freeze([
  ['teachingStart', 'teachingEnd'],
  ['advisingStart', 'advisingEnd'],
  ['scheduleSwapStart', 'scheduleSwapEnd'],
]);

class SeedError extends Error {}

const idOf = (value) => String(value?._id ?? value);
const recordKey = ({ student, course, term }) => `${idOf(student)}:${idOf(course)}:${idOf(term)}`;
const gradeIndex = (student, course, termName) => createHash('sha256')
  .update(`${idOf(student)}:${idOf(course)}:${termName}`)
  .digest().readUInt32BE(0) % GRADE_LABELS.length;

export function termNameForSemester(currentSemester, courseSemester) {
  if (!Number.isInteger(currentSemester) || currentSemester < 1 || currentSemester > 9 || currentSemester % 2 !== 1) {
    throw new SeedError('Normal student currentSemester must be an odd number from 1 to 9 for this term sequence.');
  }
  if (!Number.isInteger(courseSemester) || courseSemester < 1 || courseSemester > currentSemester) {
    throw new SeedError('Course recommended semester is invalid for the student.');
  }
  return RECORD_TERM_NAMES[RECORD_TERM_NAMES.length - 1 - (currentSemester - courseSemester)];
}

function shiftCalendarYear(value, years) {
  return new Date(Date.UTC(
    value.getUTCFullYear() + years, value.getUTCMonth(), value.getUTCDate(),
    value.getUTCHours(), value.getUTCMinutes(), value.getUTCSeconds(), value.getUTCMilliseconds(),
  ));
}

export function historicalTermValues(name, currentWinter) {
  const [season, rawYear] = name.split(' ');
  const year = Number(rawYear);
  if (!RECORD_TERM_NAMES.includes(name) || name === CURRENT_TERM) throw new SeedError(`Unsupported historical term ${name}.`);

  if (season === 'Winter') {
    const shifted = Object.fromEntries(TERM_DATE_FIELDS.map((field) => [
      field, shiftCalendarYear(currentWinter[field], year - 2026),
    ]));
    return { name, ...shifted, isActive: false, isArchived: false };
  }

  const termStart = new Date(Date.UTC(year, 1, 1));
  const termEnd = new Date(Date.UTC(year, 5, 30));
  const fields = { termStart, termEnd };
  for (const [startField, endField] of WINDOW_PAIRS) {
    const startOffset = currentWinter[startField].getTime() - currentWinter.termStart.getTime();
    const endOffset = currentWinter.termEnd.getTime() - currentWinter[endField].getTime();
    fields[startField] = new Date(termStart.getTime() + startOffset);
    fields[endField] = new Date(termEnd.getTime() - endOffset);
  }
  return { name, ...fields, isActive: false, isArchived: false };
}

function courseHours(course) {
  const hours = course.lectureHours + course.tutorialHours + course.labHours;
  if (!Number.isInteger(hours) || hours <= 0) throw new SeedError(`Course ${course.code} has invalid credit hours.`);
  return hours;
}

function recommendedSemester(course, majorId) {
  if (!(course.majors ?? []).some((major) => idOf(major) === majorId)) return null;
  const matches = (course.recommendedSemesters ?? []).filter((entry) => idOf(entry.major) === majorId);
  if (matches.length !== 1 || !Number.isInteger(matches[0].semester) || matches[0].semester < 1) {
    throw new SeedError(`Course ${course.code} has no unique valid recommended semester for a normal student's major.`);
  }
  return matches[0].semester;
}

// Improve only the weakest grades needed to keep normal students below 3.7.
// An all-D+ term is exactly 3.7, so it also needs at least one improvement.
export function capTermGrades(rows) {
  const hours = rows.reduce((sum, row) => sum + row.hours, 0);
  if (!hours) throw new SeedError('A student term has no course hours.');
  let weightedTenths = rows.reduce((sum, row) => sum + GRADE_TENTHS[row.grade] * row.hours, 0);
  for (const [from, to] of [['D', 'D+'], ['D+', 'C-']]) {
    const candidates = rows.filter((row) => row.grade === from)
      .sort((a, b) => b.hours - a.hours || a.code.localeCompare(b.code));
    for (const row of candidates) {
      if (weightedTenths < 37 * hours) break;
      row.grade = to;
      weightedTenths -= (GRADE_TENTHS[from] - GRADE_TENTHS[to]) * row.hours;
    }
  }
  if (weightedTenths >= 37 * hours) throw new SeedError('Could not keep a student term GPA below 3.7.');
  return { hours, weightedTenths };
}

export async function runRecordSeed({ apply = false, log = console.log } = {}) {
  if (AcademicTerm.collection.name !== 'academicterms' || AcademicRecord.collection.name !== 'academicrecords'
    || User.collection.name !== 'users') {
    throw new SeedError('Refusing to write outside academicterms, academicrecords and student GPA fields in users.');
  }

  const [existingTerms, students, courses] = await Promise.all([
    AcademicTerm.find({ name: { $in: RECORD_TERM_NAMES } }),
    User.find({ role: 'normal_student' }).select('_id studentId major currentSemester role gpa academicStanding').lean(),
    Course.find({ isArchived: false })
      .select('_id code courseType majors recommendedSemesters lectureHours tutorialHours labHours')
      .lean(),
  ]);
  if (!students.length) throw new SeedError('No normal students found. No records were written.');

  const termByName = new Map(existingTerms.map((term) => [term.name, term]));
  if (termByName.size !== existingTerms.length) throw new SeedError('Duplicate academic term names found.');
  const currentWinter = termByName.get(CURRENT_TERM);
  if (!currentWinter || currentWinter.isArchived || !currentWinter.isActive) {
    throw new SeedError('The existing active, non-archived Winter 2026 term is required.');
  }
  if (currentWinter.termStart?.getUTCFullYear() !== 2026 || currentWinter.termEnd?.getUTCFullYear() !== 2027
    || TERM_DATE_FIELDS.some((field) => !(currentWinter[field] instanceof Date) || Number.isNaN(currentWinter[field].getTime()))) {
    throw new SeedError('Winter 2026 has invalid date windows for historical-term generation.');
  }

  const newTerms = [];
  for (const name of RECORD_TERM_NAMES.slice(0, -1)) {
    const existing = termByName.get(name);
    if (existing) {
      if (existing.isActive || existing.isArchived) throw new SeedError(`${name} must be inactive and non-archived.`);
      continue;
    }
    const term = new AcademicTerm(historicalTermValues(name, currentWinter));
    await term.validate();
    termByName.set(name, term);
    newTerms.push(term);
  }

  const majorIds = [...new Set(students.map((student) => idOf(student.major)))];
  const majors = await mongoose.connection.db.collection('majors')
    .find({ _id: { $in: majorIds.filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)) } },
      { projection: { _id: 1 } }).toArray();
  const knownMajors = new Set(majors.map(idOf));
  for (const student of students) {
    if (!knownMajors.has(idOf(student.major))) throw new SeedError(`Normal student ${idOf(student)} has no valid major.`);
    termNameForSemester(student.currentSemester, 1);
  }

  students.sort((a, b) => String(a.studentId ?? '').localeCompare(String(b.studentId ?? '')) || idOf(a).localeCompare(idOf(b)));
  courses.sort((a, b) => a.code.localeCompare(b.code) || idOf(a).localeCompare(idOf(b)));
  const planned = [];
  const plannedGpas = new Map();
  for (const student of students) {
    const rowsByTerm = new Map();
    for (const course of courses) {
      const semester = recommendedSemester(course, idOf(student.major));
      if (semester === null || semester > student.currentSemester) continue;
      if (String(course.courseType).trim().toUpperCase() === 'ELECTIVE') {
        throw new SeedError(`Course ${course.code} is an elective without a recorded student choice.`);
      }
      const termName = termNameForSemester(student.currentSemester, semester);
      const term = termByName.get(termName);
      const row = {
        student: student._id, course: course._id, term: term._id,
        status: 'completed', grade: GRADE_LABELS[gradeIndex(student._id, course._id, termName)],
        hours: courseHours(course), code: course.code, termName,
      };
      if (!rowsByTerm.has(termName)) rowsByTerm.set(termName, []);
      rowsByTerm.get(termName).push(row);
    }
    if (!rowsByTerm.size) throw new SeedError(`Normal student ${idOf(student)} has no matching catalogue courses.`);

    let totalHours = 0;
    let totalWeightedTenths = 0;
    for (const rows of rowsByTerm.values()) {
      const totals = capTermGrades(rows);
      totalHours += totals.hours;
      totalWeightedTenths += totals.weightedTenths;
      planned.push(...rows);
    }
    if (totalWeightedTenths >= 37 * totalHours) throw new SeedError(`Normal student ${idOf(student)} reaches or exceeds the cumulative GPA limit.`);
    plannedGpas.set(idOf(student), totalWeightedTenths / (10 * totalHours));
  }

  const usedGrades = new Set(planned.map((row) => row.grade));
  if (GRADE_LABELS.some((grade) => !usedGrades.has(grade))) {
    throw new SeedError('The planned records do not cover every grade from A+ through D.');
  }

  const plannedByKey = new Map(planned.map((row) => [recordKey(row), row]));
  if (plannedByKey.size !== planned.length) throw new SeedError('Duplicate student/course/term combinations were planned.');
  const existingRecords = await AcademicRecord.find({ student: { $in: students.map((student) => student._id) } })
    .select('student course term status grade').lean();
  function validateExistingRecords(records) {
    const existingKeys = new Set();
    for (const record of records) {
      const key = recordKey(record);
      const expected = plannedByKey.get(key);
      if (!expected || existingKeys.has(key) || record.status !== 'completed' || record.grade !== expected.grade) {
        throw new SeedError(`An existing academic record conflicts with the planned normal-student history (${key}).`);
      }
      existingKeys.add(key);
    }
    return existingKeys;
  }
  const existingKeys = validateExistingRecords(existingRecords);
  const newRecords = planned.filter((row) => !existingKeys.has(recordKey(row)))
    .map(({ student, course, term, status, grade }) => ({ student, course, term, status, grade }));
  for (const record of newRecords) await new AcademicRecord(record).validate();

  const result = {
    students: students.length,
    termsCreated: newTerms.length,
    termsExisting: existingTerms.length,
    recordsCreated: newRecords.length,
    recordsExisting: existingRecords.length,
    recordsTotal: planned.length,
    gpasUpdated: students.filter((student) => student.gpa !== plannedGpas.get(idOf(student))
      || student.academicStanding !== academicStandingForGpa(plannedGpas.get(idOf(student)))).length,
    applied: apply,
  };
  log(`Database: ${mongoose.connection.db.databaseName}`);
  log(`Normal students: ${result.students}; historical terms: ${result.termsCreated} to create, ${result.termsExisting} existing; completed records: ${result.recordsCreated} to create, ${result.recordsExisting} existing.`);
  log('Grade range A+–D and term/cumulative GPA limits validated in memory.');
  log(`Stored student GPAs: ${result.gpasUpdated} to update.`);
  if (!apply) {
    log('Preview only. Pass --apply to write academic terms, records and student GPAs.');
    return result;
  }
  if (newTerms.length || newRecords.length || result.gpasUpdated) {
    await AcademicTerm.createIndexes();
    await AcademicRecord.createIndexes();
    await withAcademicRecordTransaction(async (session) => {
        const lockedStudents = [];
        // Use the same ordering as GPA backfills to avoid competing multi-student locks.
        for (const student of [...students].sort((a, b) => idOf(a).localeCompare(idOf(b)))) {
          const locked = await lockStudentForAcademicRecords(student._id, session);
          if (locked.role !== 'normal_student' || idOf(locked.major) !== idOf(student.major)
            || locked.currentSemester !== student.currentSemester) {
            throw new SeedError('A student changed since preflight; rerun the seed preview.');
          }
          lockedStudents.push(locked);
        }
        validateExistingRecords(await AcademicRecord.find({ student: { $in: students.map((student) => student._id) } })
          .select('student course term status grade').session(session).lean());
        if (newTerms.length) await AcademicTerm.insertMany(newTerms.map((term) => term.toObject()), { session, ordered: true });
        if (newRecords.length) await AcademicRecord.insertMany(newRecords, { session, ordered: true });
        for (const student of lockedStudents) {
          const updated = await recalculateLockedStudentGpa(student, session);
          if (updated.role !== 'normal_student' || updated.gpa !== plannedGpas.get(idOf(student))) {
            throw new SeedError('Course hours changed since preflight; rerun the seed preview.');
          }
        }
    });
  }
  log('Academic terms, normal-student records and stored GPAs applied.');
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--apply') || args.length > 1) throw new SeedError('Only the optional --apply argument is supported.');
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
    await runRecordSeed({ apply: args.includes('--apply') });
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof SeedError ? error.message
      : 'Academic record seeding failed. The term/record/GPA transaction did not commit; resolve the database error and rerun.');
    process.exitCode = 1;
  });
}

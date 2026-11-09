import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import { resolveTeachingMajors } from '../config/teachingMajors.js';
import { withCurriculumTransaction } from '../config/offeringTransactions.js';

export const ELECTIVE_NAMES = Object.freeze(['Artificial Intelligence', 'Machine Learning', 'Natural Language Processing',
  'Data Science', 'Computer Vision', 'Data Mining', 'Cybersecurity', 'Cloud Computing', 'Distributed Systems', 'Recommender Systems']);
export const ELECTIVE_REQUIREMENTS = Object.freeze([{ semester: 9, count: 2 }, { semester: 10, count: 2 }]);
export function electiveSeedCourses(majors) {
  const ids = Object.values(resolveTeachingMajors(majors)).map((major) => major._id);
  return ELECTIVE_NAMES.map((name, index) => ({ code: `ELCT${901 + index}`, name, lectureHours: 2, tutorialHours: 2,
    labHours: 0, courseType: 'ELECTIVE', majors: ids, recommendedSemesters: ids.map((major) => ({ major, semester: 9 })),
    prerequisites: [], corequisites: [], isArchived: false }));
}
export function planElectiveSeed(majors, courses) {
  const wanted = electiveSeedCourses(majors);
  const conflicts = [];
  const inserts = wanted.filter((row) => {
    const existing = courses.find((course) => course.code === row.code);
    if (!existing) return true;
    for (const field of ['name', 'lectureHours', 'tutorialHours', 'labHours', 'courseType', 'isArchived']) {
      if ((existing[field] ?? (field === 'isArchived' ? false : undefined)) !== row[field]) conflicts.push(`${row.code}: existing ${field} differs`);
    }
    if (existing.majors.length !== row.majors.length || row.majors.some((id) => !existing.majors.some((value) => String(value) === String(id)))) conflicts.push(`${row.code}: existing majors differ`);
    if (existing.recommendedSemesters?.length !== row.recommendedSemesters.length || row.recommendedSemesters.some((entry) => !existing.recommendedSemesters?.some((value) => String(value.major) === String(entry.major) && value.semester === 9))) conflicts.push(`${row.code}: existing recommended semesters differ`);
    if (existing.prerequisites?.length || existing.corequisites?.length) conflicts.push(`${row.code}: existing dependencies differ`);
    return false;
  });
  const updates = Object.values(resolveTeachingMajors(majors)).filter((major) => {
    if (major.requiredElectivesBySemester === undefined) return true;
    const entries = [...major.requiredElectivesBySemester].sort((a, b) => a.semester - b.semester).map(({ semester, count }) => ({ semester, count }));
    if (JSON.stringify(entries) !== JSON.stringify(ELECTIVE_REQUIREMENTS)) conflicts.push(`${major.name}: elective requirements already differ; use the quota editor`);
    return false;
  });
  return { inserts, updates, conflicts };
}
export async function seedElectives({ apply = false } = {}) {
  const readPlan = async (session = null) => planElectiveSeed(await Major.find({}).session(session).lean(),
    await Course.find({ code: { $in: ELECTIVE_NAMES.map((_, index) => `ELCT${901 + index}`) } }).session(session).lean());
  const preview = await readPlan();
  if (preview.conflicts.length) throw new Error(`Elective seed conflicts: ${preview.conflicts.join('; ')}`);
  if (!apply) return { mode: 'preview', coursesToInsert: preview.inserts.length, majorsToConfigure: preview.updates.length, codes: preview.inserts.map((row) => row.code) };
  await Course.init();
  return withCurriculumTransaction(async (session) => {
    const plan = await readPlan(session);
    if (plan.conflicts.length) throw new Error(`Elective seed conflicts: ${plan.conflicts.join('; ')}`);
    for (const course of plan.inserts) await new Course(course).save({ session });
    for (const major of plan.updates) await Major.updateOne({ _id: major._id }, { $set: { requiredElectivesBySemester: ELECTIVE_REQUIREMENTS } }, { session, runValidators: true });
    return { mode: 'apply', insertedCourses: plan.inserts.length, configuredMajors: plan.updates.length, electiveCourses: 10 };
  });
}
async function main() {
  if (process.argv.slice(2).some((arg) => arg !== '--apply')) throw new Error('Usage: npm run seed:electives [-- --apply]');
  dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });
  if (!process.env.MONGO_URL) throw new Error('MONGO_URL is not set');
  const apply = process.argv.includes('--apply');
  await mongoose.connect(process.env.MONGO_URL, { autoIndex: apply, autoCreate: apply });
  try { console.log(JSON.stringify(await seedElectives({ apply: process.argv.includes('--apply') }), null, 2)); }
  finally { await mongoose.disconnect(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => {
  console.error(error.name === 'Error' ? error.message : `Elective seed failed (${error.name})`); process.exitCode = 1;
});

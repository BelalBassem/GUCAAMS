import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import User from '../models/userModel.js';
import Term from '../models/termModel.js';
import Offering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';
import Record from '../models/academicRecordModel.js';
import Declaration from '../models/electiveDeclarationModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import { planElectiveSeed } from './seedElectives.js';
import { isElective } from '../config/electiveProgress.js';
import { idOf } from '../config/generatedTimetable.js';

// Read-only: no model initialization, transactions, sentinel locks or repair writes.
export async function verifyElectives() {
  const [courses, majors, users, terms, offerings, rooms, records, declarations, schedules] = await Promise.all([
    Course.find({}).lean(), Major.find({}).lean(), User.find({}).select('_id role major').lean(),
    Term.find({}).select('_id').lean(), Offering.find({}).lean(), Room.find({}).lean(),
    Record.find({}).select('_id student course term').lean(), Declaration.find({}).lean(), ElectiveSchedule.find({}).lean(),
  ]);
  const byId = (rows) => new Map(rows.map((row) => [idOf(row), row]));
  const courseMap = byId(courses), majorMap = byId(majors), userMap = byId(users), termMap = byId(terms);
  const offeringMap = byId(offerings), roomMap = byId(rooms), recordMap = byId(records);
  const issues = [];
  const check = (condition, message) => { if (!condition) issues.push(message); };
  const electiveCourses = courses.filter(isElective);
  for (const course of electiveCourses) {
    for (const major of course.majors ?? []) check(majorMap.has(idOf(major)), `${course.code}: missing major`);
    for (const entry of course.recommendedSemesters ?? []) check(majorMap.has(idOf(entry.major)), `${course.code}: missing recommended major`);
    for (const dependency of [...(course.prerequisites ?? []), ...(course.corequisites ?? [])]) check(courseMap.has(idOf(dependency)), `${course.code}: missing dependency`);
  }
  for (const offering of offerings.filter((row) => isElective(courseMap.get(idOf(row.course))))) {
    check(termMap.has(idOf(offering.term)), 'Elective offering: missing term');
    if (offering.publicationStatus === 'published') check(Number.isInteger(offering.electiveBlock) && offering.electiveBlock > 0, 'Published elective offering: missing choice block');
    for (const instructor of offering.instructors ?? []) check(userMap.has(idOf(instructor.userId)), 'Elective offering: missing instructor');
  }
  for (const schedule of schedules) {
    check(termMap.has(idOf(schedule.academicTerm)) && majorMap.has(idOf(schedule.major)), 'Elective schedule: missing term or major');
    for (const block of schedule.blocks) for (const option of block.options) {
      const offering = offeringMap.get(idOf(option.courseOffering));
      check(offering && idOf(offering.term) === idOf(schedule.academicTerm) && offering.electiveBlock === block.blockNumber
        && isElective(courseMap.get(idOf(offering.course))), 'Elective schedule: invalid offering');
      for (const field of ['lecture', 'tutorial']) {
        check(roomMap.get(idOf(option[field].room))?.roomType === field.toUpperCase(), 'Elective schedule: invalid room');
        check(offering?.instructors.some((row) => idOf(row.userId) === idOf(option[field].instructorId)
          && row.instructorType === (field === 'lecture' ? 'Lecturer' : 'TA Tutorial')), 'Elective schedule: invalid instructor roster reference');
      }
    }
  }
  for (const declaration of declarations) {
    check(userMap.has(idOf(declaration.student)) && termMap.has(idOf(declaration.academicTerm)), 'Declaration: missing student or term');
    for (const selection of declaration.selections) {
      const offering = offeringMap.get(idOf(selection.courseOffering)); const record = recordMap.get(idOf(selection.academicRecord));
      check(offering && record && idOf(offering.term) === idOf(declaration.academicTerm)
        && offering.electiveBlock === selection.blockNumber && idOf(record.student) === idOf(declaration.student)
        && idOf(record.term) === idOf(declaration.academicTerm) && idOf(record.course) === idOf(offering.course), 'Declaration: invalid linked offering or academic record');
    }
  }
  const plan = planElectiveSeed(majors, courses);
  return { readOnly: true, sampleCoursesPresent: 10 - plan.inserts.length, sampleCoursesMissing: plan.inserts.map((row) => row.code),
    majorsAwaitingQuotas: plan.updates.length, seedConflicts: plan.conflicts,
    seedRerunWouldChange: Boolean(plan.inserts.length || plan.updates.length || plan.conflicts.length),
    referenceIssues: [...new Set(issues)], electiveSchedules: schedules.length, declarations: declarations.length,
    ready: !plan.inserts.length && !plan.updates.length && !plan.conflicts.length && !issues.length };
}
async function main() {
  if (process.argv.length > 2) throw new Error('Usage: npm run verify:electives');
  dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env'), quiet: true });
  if (!process.env.MONGO_URL) throw new Error('MONGO_URL is not set');
  await mongoose.connect(process.env.MONGO_URL, { autoIndex: false, autoCreate: false });
  try { console.log(JSON.stringify(await verifyElectives(), null, 2)); }
  finally { await mongoose.disconnect(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((error) => {
  console.error(error.name === 'Error' ? error.message : `Elective verification failed (${error.name})`); process.exitCode = 1;
});

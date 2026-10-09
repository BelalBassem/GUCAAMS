import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import AcademicTerm from '../models/termModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import { buildAdvisingSeedPlan, seedTermValues, runAdvisingRecordSeed } from '../seedAdvisingRecords.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import OfferingTermLock from '../models/offeringTermLockModel.js';
import { buildAdvisingRepairPlan } from '../config/advisingSeedRepair.js';
const id = () => new mongoose.Types.ObjectId();
const asOf = new Date('2026-10-09Z');
function fixture() {
  const majors = [{ _id: id(), name: 'Computer Science and Engineering' }, { _id: id(), name: 'Digital Media Engineering and Technology' }];
  for (const major of majors) major.requiredElectivesBySemester = [{ semester: 9, count: 2 }, { semester: 10, count: 2 }];
  const winter = { _id: id(), name: 'Winter 2026', isActive: true, isArchived: false,
    termStart: new Date('2026-09-05Z'), termEnd: new Date('2027-01-15Z'), teachingStart: new Date('2026-09-12Z'), teachingEnd: new Date('2026-12-11Z'),
    advisingStart: new Date('2026-09-06Z'), advisingEnd: new Date('2026-09-15Z'), scheduleSwapStart: new Date('2026-09-08Z'), scheduleSwapEnd: new Date('2026-09-11Z') };
  const courses = [];
  for (const major of majors) for (let semester = 1; semester <= 10; semester++) {
    for (let number = 1; number <= 3; number++) {
      const previous = courses.find((row) => row.code === `${majors.indexOf(major)}-${semester - 1}-2`);
      courses.push({ _id: id(), code: `${majors.indexOf(major)}-${semester}-${number}`, courseType: number === 3 ? 'HUMA' : 'CORE',
        majors: [major._id], recommendedSemesters: [{ major: major._id, semester }], lectureHours: 2, tutorialHours: 1, labHours: 0,
        prerequisites: number === 2 && previous ? [previous._id] : [], corequisites: [], isArchived: false });
    }
  }
  const users = Array.from({ length: 12 }, (_, index) => ({ _id: id(), email: `adv${String(index).padStart(2, '0')}@student.guc.edu.eg`,
    fullName: `Advising ${index}`, studentId: `${index < 2 ? 70 : index < 3 ? 49 : 58}-${1000 + index}`,
    major: majors[index % 2]._id, currentSemester: index < 2 ? 1 : index < 3 ? 15 : 9, role: 'advising_student',
    advisingReasons: ['TRANSFER', 'PROBATION'] }));
  return { users, majors, courses, terms: [winter], records: [], approvals: [] };
}
test('advising seed covers reasons, eight Spring accounts, makeup histories and missing courses without fake grades', async () => {
  const source = fixture(); const before = JSON.stringify(source.terms[0]);
  const plan = buildAdvisingSeedPlan(source, { asOf });
  assert.equal(plan.newStudents.length, 8);
  assert.equal(new Set(plan.newStudents.map((row) => row.email)).size, 8);
  assert.ok(plan.newTerms.some((term) => term.name === 'Winter 2019'));
  assert.equal(JSON.stringify(source.terms[0]), before);
  assert.ok(plan.newTerms.every((term) => !term.isActive && !term.isArchived));
  assert.ok(plan.newRecords.some((row) => row.assessmentHistory?.some((item) => item.attemptNumber === 2)));
  assert.ok(plan.newRecords.some((row) => row.assessmentHistory?.some((item) => item.attemptNumber === 1 && item.grade !== 'F')));
  assert.ok(plan.newRecords.every((row) => row.status !== 'unattended'));
  for (const result of plan.standings) assert.ok(result.standing.advisingReasons.length);
  const reasons = new Set(plan.standings.flatMap((row) => row.standing.advisingReasons));
  for (const reason of ['PROBATION', 'FAILED_COURSES', 'SPRING_INTAKE', 'PREREQUISITE_BLOCKED', 'ADVANCED_COURSES']) assert.ok(reasons.has(reason), reason);
  for (const term of plan.newTerms) await new AcademicTerm(term).validate();
  for (const record of plan.newRecords) await new AcademicRecord(record).validate();
});
test('seed plan reruns reuse matching histories and reject conflicts', () => {
  const source = fixture(); const first = buildAdvisingSeedPlan(source, { asOf });
  source.users.push(...first.newStudents);
  source.terms.push(...first.newTerms);
  source.records.push(...first.newRecords);
  const rerun = buildAdvisingSeedPlan(source, { asOf });
  assert.equal(rerun.newRecords.length, 0); assert.equal(rerun.newStudents.length, 0); assert.equal(rerun.newTerms.length, 0);
  source.records[0].grade = 'FX';
  assert.throws(() => buildAdvisingSeedPlan(source, { asOf }), /conflicts/);
});
test('seed date defaults stay inside required term boundaries', async () => {
  const winter = fixture().terms[0];
  for (const name of ['Winter 2019', 'Spring 2020', 'Spring Makeup 2020', 'Summer Round 1 2020', 'Summer Makeup 2020']) {
    await new AcademicTerm(seedTermValues(name, winter)).validate();
  }
});

function database(t) {
  const state = fixture(); let writes = 0; let rejectStanding = false;
  const models = { users: User, courses: Course, terms: AcademicTerm, records: AcademicRecord, approvals: PrerequisiteApproval, majors: Major };
  const same = (a, b) => String(a?._id ?? a) === String(b?._id ?? b);
  const query = (work) => ({ sort() { return this; }, select() { return this; }, session() { return this; }, lean() { return this; },
    then(resolve, reject) { return Promise.resolve().then(work).then(resolve, reject); } });
  for (const [name, Model] of Object.entries(models)) {
    t.mock.method(Model, 'find', (filter) => query(() => state[name].filter((row) => !filter?.student || same(row.student, filter.student))
      .filter((row) => !filter?.revokedAt || !row.revokedAt).map((row) => ({ ...row })).sort((a, b) => String(a._id).localeCompare(String(b._id)))));
    t.mock.method(Model, 'createIndexes', async () => {});
    t.mock.method(Model, 'insertMany', async (rows) => { writes += rows.length; state[name].push(...rows.map((row) => new Model(row).toObject())); });
  }
  t.mock.method(Major, 'exists', (filter) => query(() => state.majors.some((row) => same(row, filter._id))));
  t.mock.method(OfferingTermLock, 'init', async () => {});
  t.mock.method(OfferingTermLock, 'updateOne', async () => ({}));
  t.mock.method(mongoose, 'startSession', async () => ({ endSession: async () => {}, async withTransaction(work) {
    const before = JSON.stringify(state);
    try { return await work(); } catch (error) { Object.assign(state, JSON.parse(before)); throw error; }
  } }));
  t.mock.method(User, 'findOneAndUpdate', (filter) => query(() => {
    const row = state.users.find((user) => same(user, filter._id));
    row.__v = (row.__v ?? 0) + 1; writes += 1; return { ...row };
  }));
  t.mock.method(User.prototype, 'save', async function () { await this.validate(); state.users.push(this.toObject()); writes += 1; return this; });
  t.mock.method(User, 'updateOne', async (filter, update) => {
    if (rejectStanding && update.$set) throw new Error('Standing update failed');
    const user = state.users.find((row) => same(row, filter._id));
    if (update.$set) Object.assign(user, update.$set);
    for (const [key, value] of Object.entries(update.$push ?? {})) (user[key] ??= []).push(value);
    writes += 1;
  });
  t.mock.method(AcademicRecord, 'replaceOne', async (filter, row) => { state.records[state.records.findIndex((entry) => same(entry, filter._id))] = new AcademicRecord(row).toObject(); writes += 1; });
  t.mock.method(AcademicRecord, 'deleteOne', async (filter) => { state.records = state.records.filter((row) => !same(row, filter._id)); writes += 1; });
  t.mock.method(AcademicTerm, 'updateOne', async (filter, update) => { Object.assign(state.terms.find((row) => same(row, filter._id)), update.$set); writes += 1; });
  return { state, writes: () => writes, fail() { rejectStanding = true; }, resume() { rejectStanding = false; } };
}
test('seed preview writes nothing, apply is atomic, and applied reruns do not write', async (t) => {
  const db = database(t);
  const before = JSON.stringify(db.state.terms[0]);
  const options = { asOf, log() {} };
  await runAdvisingRecordSeed(options); assert.equal(db.writes(), 0);
  const applied = await runAdvisingRecordSeed({ ...options, apply: true });
  assert.equal(applied.studentsCreated, 8);
  assert.equal(JSON.stringify(db.state.terms.find((term) => term.name === 'Winter 2026')), before);
  const after = JSON.stringify(db.state); const writes = db.writes();
  const rerun = await runAdvisingRecordSeed({ ...options, apply: true });
  assert.equal(rerun.recordsCreated, 0); assert.equal(rerun.studentsUpdated, 0);
  assert.equal(db.writes(), writes); assert.equal(JSON.stringify(db.state), after);
});
test('a failed standing write rolls back accounts, terms, records and classifications', async (t) => {
  const db = database(t); const before = JSON.stringify(db.state); db.fail();
  await assert.rejects(runAdvisingRecordSeed({ apply: true, asOf, log() {} }), /Standing update failed/);
  assert.equal(JSON.stringify(db.state), before);
});
test('seeded coursework exceptions use an existing assigned advisor and remain idempotent', () => {
  const source = fixture(); const actor = { _id: id(), role: 'advisor', isActive: true, email: 'advisor@guc.edu.eg' };
  source.users[3].assignedAdvisor = actor._id; source.users.push(actor);
  const first = buildAdvisingSeedPlan(source, { asOf });
  assert.equal(first.newApprovals.length, 1);
  assert.equal(String(first.newApprovals[0].approvedBy), String(actor._id));
  source.users.push(...first.newStudents); source.terms.push(...first.newTerms); source.records.push(...first.newRecords); source.approvals.push(...first.newApprovals);
  assert.equal(buildAdvisingSeedPlan(source, { asOf }).newApprovals.length, 0);
});

test('repair verifies seed ownership, supports recovery records, preserves original deadlines and reruns unchanged', () => {
  const source = fixture(); const first = buildAdvisingSeedPlan(source, { asOf });
  source.users.push(...first.newStudents); source.terms = first.terms; source.records.push(...first.newRecords);
  const legacy = () => buildAdvisingSeedPlan({ ...source, records: [] }, { asOf });
  const repaired = buildAdvisingRepairPlan(source, legacy(), { asOf, seedTermValues });
  assert.equal(repaired.conflicts.length, 0);
  assert.ok(repaired.recordUpdates.length > 0);
  assert.ok(repaired.plannedRecords.some((row) => row.originTerm));
  for (const row of repaired.plannedRecords) assert.equal(row.seedProvenance.version, 2);
  source.records = repaired.plannedRecords; source.terms = repaired.terms;
  const rerun = buildAdvisingRepairPlan(source, legacy(), { asOf, seedTermValues });
  assert.equal(rerun.newRecords.length, 0); assert.equal(rerun.recordUpdates.length, 0); assert.equal(rerun.recordDeletes.length, 0);
  source.records.find((row) => row.grade).grade = 'FX';
  const conflict = buildAdvisingRepairPlan(source, legacy(), { asOf, seedTermValues });
  assert.ok(conflict.conflicts.some((row) => /modified/.test(row.message)));
});

test('repair requires its reviewed preview, retains transactional snapshots, and reruns without writes', async (t) => {
  const db = database(t); const options = { asOf, log() {} };
  await runAdvisingRecordSeed({ ...options, apply: true });
  const before = JSON.stringify(db.state); const writes = db.writes();
  const preview = await runAdvisingRecordSeed({ ...options, repairSeeded: true });
  assert.equal(db.writes(), writes);
  assert.match(preview.reviewToken, /^[a-f0-9]{64}$/);
  await assert.rejects(runAdvisingRecordSeed({ ...options, repairSeeded: true, apply: true }), /review token/);
  assert.equal(JSON.stringify(db.state), before);
  db.fail();
  await assert.rejects(runAdvisingRecordSeed({ ...options, repairSeeded: true, apply: true, reviewedPlan: preview.reviewToken }), /Standing update failed/);
  assert.equal(JSON.stringify(db.state), before);
  db.resume();
  await runAdvisingRecordSeed({ ...options, repairSeeded: true, apply: true, reviewedPlan: preview.reviewToken });
  assert.ok(db.state.users.filter((row) => row.role === 'advising_student').every((row) => row.academicSeedSnapshots?.length === 1));
  const after = JSON.stringify(db.state); const afterWrites = db.writes();
  const rerun = await runAdvisingRecordSeed({ ...options, repairSeeded: true, apply: true });
  assert.equal(rerun.recordsCreated + rerun.recordsUpdated + rerun.recordsDeleted + rerun.studentsUpdated, 0);
  assert.equal(db.writes(), afterWrites); assert.equal(JSON.stringify(db.state), after);
});

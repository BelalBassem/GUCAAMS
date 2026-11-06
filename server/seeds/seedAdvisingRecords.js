import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import AcademicTerm from '../models/termModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import Major from '../models/majorModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import { SEED_PASSWORD } from './seedUsers.js';
import { withAcademicRecordTransaction, lockStudentForAcademicRecords } from '../controllers/academicRecordWriteService.js';
import { recalculateLockedStudentStanding } from '../controllers/studentStandingService.js';
import { calculateStudentStanding, expectedTermName, idOf, recommendedSemester, dependencyBlocks, standingChanges } from '../config/studentStanding.js';
import { MAKEUP_GRADES, PASSING_GRADES } from '../config/studentGpa.js';
import { standingCommand, reportStandingError } from './backfillStudentStanding.js';
import { buildAdvisingRepairPlan } from '../config/advisingSeedRepair.js';

const fields = ['termStart', 'termEnd', 'teachingStart', 'teachingEnd', 'advisingStart', 'advisingEnd', 'scheduleSwapStart', 'scheduleSwapEnd'];
const stableId = (key) => new mongoose.Types.ObjectId(createHash('sha256').update(`advising-seed:${key}`).digest('hex').slice(0, 24));
const keyOf = (row) => [row.student, row.course, row.term].map(idOf).join(':');
const fail = (message) => { throw Object.assign(new Error(message), { status: 409 }); };
const plain = (row) => row.toObject ? row.toObject() : row;
const snapshotHash = (source) => createHash('sha256').update(JSON.stringify(source)).digest('hex');
export function seedTermValues(name, winter) {
  const year = Number(name.split(' ').at(-1));
  const shift = (value) => { const date = new Date(value); date.setUTCFullYear(date.getUTCFullYear() + year - 2026); return date; };
  if (name.startsWith('Winter ')) return { name, ...Object.fromEntries(fields.map((field) => [field, shift(winter[field])])), isActive: false, isArchived: false };
  if (name.startsWith('Spring ') && !name.startsWith('Spring Makeup')) {
    const termStart = new Date(Date.UTC(year, 1, 1)); const termEnd = new Date(Date.UTC(year, 5, 30, 23, 59, 59, 999));
    const values = { name, termStart, termEnd, isActive: false, isArchived: false };
    for (const [start, end] of [['teachingStart', 'teachingEnd'], ['advisingStart', 'advisingEnd'], ['scheduleSwapStart', 'scheduleSwapEnd']]) {
      values[start] = new Date(+termStart + (new Date(winter[start]) - new Date(winter.termStart)));
      values[end] = new Date(+termEnd - (new Date(winter.termEnd) - new Date(winter[end])));
    }
    return values;
  }
  const [month, lastDay] = name.startsWith('Spring Makeup') ? [1, 15] : name.startsWith('Summer Round 1') ? [6, 15] : [7, 31];
  const start = new Date(Date.UTC(year, month, 1)); const end = new Date(Date.UTC(year, month, lastDay, 23, 59, 59, 999));
  return { name, isActive: false, isArchived: false, ...Object.fromEntries(fields.map((field) => [field, field.endsWith('Start') ? start : end])) };
}

export function buildAdvisingSeedPlan(source, { asOf = new Date() } = {}) {
  const { users, courses, terms: originalTerms, records: existingRecords, approvals: existingApprovals, majors } = source;
  const ids = users.map((user) => user.studentId).filter(Boolean);
  if (new Set(ids).size !== ids.length) fail('Existing student IDs are not unique');
  const emails = users.map((user) => String(user.email).trim().toLowerCase());
  if (new Set(emails).size !== emails.length) fail('Existing account emails are not unique');
  const winter = originalTerms.find((term) => term.name === 'Winter 2026' && term.isActive && !term.isArchived);
  if (!winter || fields.some((field) => Number.isNaN(+new Date(winter[field])))) fail('Active Winter 2026 with valid windows is required');
  const students = users.filter((user) => user.role === 'advising_student').map((user) => ({ ...user }));
  const newStudents = [];
  const occupied = new Set(users.map((user) => user.studentId).filter(Boolean));
  for (const [prefix, semester] of [[59, 8], [62, 6], [65, 4], [68, 2]]) {
    for (const code of ['CSEN', 'DMET']) {
      const matching = majors.filter((major) => code === 'CSEN' ? /computer science and engineering/i.test(major.name)
        : /digital media engineering and technology/i.test(major.name));
      if (matching.length !== 1) fail(`Expected one canonical ${code} major`);
      const email = `advising.spring.${prefix}.${code.toLowerCase()}@student.guc.edu.eg`;
      const existing = users.find((user) => user.email === email);
      if (existing) {
        if (existing.role !== 'advising_student' || existing.currentSemester !== semester || idOf(existing.major) !== idOf(matching[0])
          || !existing.studentId?.startsWith(`${prefix}-`)) fail(`Spring seed account conflicts: ${email}`);
        continue;
      }
      let suffix = 8000;
      while (occupied.has(`${prefix}-${suffix}`) && suffix <= 9999) suffix += 1;
      if (suffix > 9999) fail(`No free seed ID in prefix ${prefix}`);
      occupied.add(`${prefix}-${suffix}`);
      const student = { _id: stableId(email), email, fullName: `Spring ${prefix} ${code} Student`, role: 'advising_student',
        studentId: `${prefix}-${suffix}`, major: matching[0]._id, currentSemester: semester, isActive: true, password: SEED_PASSWORD };
      students.push(student); newStudents.push(student);
    }
  }
  if (!students.length) fail('No advising students found');
  students.sort((a, b) => a.email.localeCompare(b.email));
  const terms = originalTerms.map((term) => ({ ...term }));
  const newTerms = []; const termUpdates = [];
  let earliest = 'Winter 2026';
  for (const student of students) {
    if (!Number.isInteger(student.currentSemester) || student.currentSemester < 1
      || !majors.some((major) => idOf(major) === idOf(student.major))) fail(`Invalid student major/semester: ${student.email}`);
    const name = expectedTermName(student, 1);
    if (!name) fail(`Invalid student ID: ${student.email}`);
    const year = Number(name.split(' ').at(-1));
    if (year < Number(earliest.split(' ').at(-1))) earliest = `Winter ${name.startsWith('Spring') ? year - 1 : year}`;
  }
  function ensure(name) {
    let term = terms.find((row) => row.name === name);
    if (term) { if (term.isArchived) fail(`Required term is archived: ${name}`); return term; }
    term = { _id: stableId(name), ...seedTermValues(name, winter) };
    terms.push(term); newTerms.push(term); return term;
  }
  const origins = [];
  for (let year = Number(earliest.split(' ').at(-1)); year <= 2026; year += 1) {
    origins.push(ensure(`Winter ${year}`));
    if (year < 2026) origins.push(ensure(`Spring ${year + 1}`));
  }
  function link(name, attempt, origin) {
    const term = ensure(name);
    if (term.makeupAttemptNumber && term.makeupAttemptNumber !== attempt) fail(`Makeup calendar conflicts: ${name}`);
    if (new Date(term.termStart) <= new Date(origin.termEnd)) fail(`Makeup must follow enrollment: ${name}`);
    const previous = (term.makeupForTerms ?? []).map(idOf);
    if (!previous.includes(idOf(origin))) {
      term.makeupForTerms = [...(term.makeupForTerms ?? []), origin._id];
      term.makeupAttemptNumber = attempt;
      if (!newTerms.includes(term) && !termUpdates.includes(term)) termUpdates.push(term);
    }
  }
  for (const origin of origins) {
    const year = Number(origin.name.split(' ').at(-1)) + (origin.name.startsWith('Winter') ? 1 : 0);
    link(`${origin.name.startsWith('Winter') ? 'Spring Makeup' : 'Summer Round 1'} ${year}`, 1, origin);
    link(`Summer Makeup ${year}`, 2, origin);
  }
  for (const origin of origins) {
    for (const attempt of [1, 2]) {
      const matches = terms.filter((term) => term.makeupAttemptNumber === attempt && term.makeupForTerms?.some((id) => idOf(id) === idOf(origin)));
      if (matches.length !== 1) fail(`Expected one attempt-${attempt} calendar for ${origin.name}`);
    }
  }
  const termById = new Map(terms.map((term) => [idOf(term), term]));
  const termByName = new Map(terms.map((term) => [term.name, term]));
  const plannedRecords = []; const plannedApprovals = []; const standings = [];
  let matureIndex = 0;
  for (const student of students) {
    const catalogue = courses.filter((course) => !course.isArchived && ['CORE', 'HUMA'].includes(String(course.courseType).toUpperCase())
      && recommendedSemester(course, student.major) > 0).sort((a, b) => a.code.localeCompare(b.code));
    const due = catalogue.filter((course) => recommendedSemester(course, student.major) <= student.currentSemester);
    for (const course of catalogue) {
      const hours = [course.lectureHours, course.tutorialHours, course.labHours];
      const recommendations = course.recommendedSemesters.filter((entry) => idOf(entry.major) === idOf(student.major));
      if (hours.some((value) => !Number.isInteger(value) || value < 0) || hours.reduce((sum, value) => sum + value, 0) <= 0
        || recommendations.length !== 1 || !Number.isInteger(recommendations[0].semester)) fail(`Invalid course hours/curriculum: ${course.code}`);
      for (const dependency of [...(course.prerequisites ?? []), ...(course.corequisites ?? [])]) {
        if (idOf(dependency) === idOf(course) || !courses.some((row) => idOf(row) === idOf(dependency))) fail(`Invalid course dependency: ${course.code}`);
      }
    }
    if (!due.length) fail(`No required courses for ${student.email}`);
    const originOf = (course) => termByName.get(expectedTermName(student, recommendedSemester(course, student.major)));
    const mature = due.filter((course) => {
      const origin = originOf(course);
      return origin && terms.some((term) => term.makeupAttemptNumber === 2 && term.makeupForTerms?.some((id) => idOf(id) === idOf(origin)) && new Date(term.termEnd) < asOf);
    });
    const spring = Number(student.studentId.split('-')[0]) % 3 === 2;
    let scenario = spring ? 'SPRING_INTAKE' : mature.length < 3 ? 'ADVANCED_COURSES'
      : ['PROBATION', 'FAILED_COURSES', 'MISSED_SEMESTER', 'MIXED_BACKLOG', 'PREREQUISITE_BLOCKED'][matureIndex++ % 5];
    const failed = new Set(); const omitted = new Set();
    const advisor = users.find((user) => idOf(user) === idOf(student.assignedAdvisor) && user.role === 'advisor' && user.isActive !== false);
    const exceptionCourse = advisor && due.find((course) => recommendedSemester(course, student.major) === student.currentSemester
      && course.prerequisites?.some((id) => mature.some((prior) => idOf(prior) === idOf(id))));
    const exceptionPrerequisite = exceptionCourse?.prerequisites.find((id) => mature.some((prior) => idOf(prior) === idOf(id)));
    let seededApproval;
    if (exceptionCourse && !plannedApprovals.length) {
      scenario = 'PROBATION_WITH_APPROVAL'; failed.add(idOf(exceptionPrerequisite));
      const existing = existingApprovals.find((row) => idOf(row.student) === idOf(student) && idOf(row.course) === idOf(exceptionCourse)
        && idOf(row.prerequisite) === idOf(exceptionPrerequisite) && idOf(row.term) === idOf(winter));
      if (existing && (existing.revokedAt || existing.basis !== 'PASSING_COURSEWORK' || idOf(existing.approvedBy) !== idOf(advisor))) fail(`Conflicting prerequisite approval: ${student.email}`);
      seededApproval = existing ?? { _id: stableId(`${idOf(student)}:approval`), student: student._id, course: exceptionCourse._id,
        prerequisite: exceptionPrerequisite, term: winter._id, basis: 'PASSING_COURSEWORK', approvedBy: advisor._id, approvedAt: asOf };
      plannedApprovals.push(seededApproval);
    }
    if (scenario === 'PREREQUISITE_BLOCKED') {
      const dependency = due.filter((course) => recommendedSemester(course, student.major) === student.currentSemester)
        .flatMap((course) => course.prerequisites ?? []).map(idOf)
        .find((id) => mature.some((course) => idOf(course) === id));
      if (dependency) failed.add(dependency); else scenario = 'FAILED_COURSES';
    }
    if (scenario === 'MISSED_SEMESTER') {
      const group = mature.find((course) => mature.filter((other) => idOf(originOf(other)) === idOf(originOf(course))).length >= 3);
      if (group) mature.filter((course) => idOf(originOf(course)) === idOf(originOf(group))).forEach((course) => omitted.add(idOf(course)));
      else scenario = 'MIXED_BACKLOG';
    }
    if (scenario === 'FAILED_COURSES') mature.slice(0, 3).forEach((course) => failed.add(idOf(course)));
    if (scenario === 'MIXED_BACKLOG') {
      failed.add(idOf(mature[0])); mature.slice(1, 3).forEach((course) => omitted.add(idOf(course)));
    }
    // Do not invent completed follow-on courses while their prerequisite remains unpassed.
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const course of due) if ((!seededApproval || idOf(course) !== idOf(exceptionCourse)) && !failed.has(idOf(course)) && !omitted.has(idOf(course))
        && (course.prerequisites ?? []).some((id) => failed.has(idOf(id)) || omitted.has(idOf(id)))) {
        omitted.add(idOf(course)); expanded = true;
      }
    }
    const rows = [];
    for (const course of due) {
      if (omitted.has(idOf(course))) continue;
      const term = originOf(course);
      if (!term) fail(`Missing expected term for ${student.email}/${course.code}`);
      const completed = new Date(term.termEnd) < asOf;
      const grade = failed.has(idOf(course)) ? ['F', 'FF', 'FA', 'FX', 'FC', 'ABS'][plannedRecords.length % 6]
        : scenario.startsWith('PROBATION') ? 'D' : ['A+', 'A', 'B+', 'B'][plannedRecords.length % 4];
      const row = { _id: stableId(`${idOf(student)}:${idOf(course)}:${idOf(term)}`), student: student._id, course: course._id,
        term: term._id, status: completed ? 'completed' : 'in-progress' };
      if (completed) {
        row.grade = grade; row.courseworkGrade = failed.has(idOf(course)) ? 'D' : grade;
        row.assessmentHistory = [{ attemptNumber: 0, term: term._id, grade, recordedAt: term.termEnd }];
        if (failed.has(idOf(course)) && MAKEUP_GRADES.includes(grade)) {
          for (const attemptNumber of [1, 2]) {
            const makeup = terms.find((item) => item.makeupAttemptNumber === attemptNumber && item.makeupForTerms.some((id) => idOf(id) === idOf(term)));
            if (makeup && new Date(makeup.termEnd) < asOf) {
              row.grade = attemptNumber === 1 ? grade : 'FF';
              row.assessmentHistory.push({ attemptNumber, term: makeup._id, grade: row.grade, recordedAt: makeup.termEnd });
            }
          }
        }
      }
      rows.push(row); plannedRecords.push(row);
    }
    if (scenario === 'ADVANCED_COURSES') {
      const advanced = catalogue.find((course) => recommendedSemester(course, student.major) > student.currentSemester
        && !dependencyBlocks(course, winter, rows, [], termById).length);
      if (!advanced) fail(`No eligible advanced course can explain first-year advising for ${student.email}`);
      const row = { _id: stableId(`${idOf(student)}:advanced`), student: student._id, course: advanced._id, term: winter._id, status: 'in-progress' };
      rows.push(row); plannedRecords.push(row);
    }
    // Demonstrate a successful first makeup without adding a second GPA enrollment.
    const success = rows.find((row) => row.status === 'completed' && PASSING_GRADES.includes(row.grade) && !scenario.startsWith('PROBATION')
      && terms.some((term) => term.makeupAttemptNumber === 1 && term.makeupForTerms.some((id) => idOf(id) === idOf(row.term)) && new Date(term.termEnd) < asOf
        && !rows.some((followOn) => courses.find((course) => idOf(course) === idOf(followOn.course))?.prerequisites?.some((id) => idOf(id) === idOf(row.course))
          && new Date(termById.get(idOf(followOn.term)).termStart) <= new Date(term.termEnd))));
    if (success) {
      const makeup = terms.find((term) => term.makeupAttemptNumber === 1 && term.makeupForTerms?.some((id) => idOf(id) === idOf(success.term)));
      success.assessmentHistory[0].grade = 'F';
      success.assessmentHistory.push({ attemptNumber: 1, term: makeup._id, grade: success.grade, recordedAt: makeup.termEnd });
    }
    const existing = existingRecords.filter((row) => idOf(row.student) === idOf(student));
    const plannedByKey = new Map(rows.map((row) => [keyOf(row), row]));
    for (const record of existing) {
      const expected = plannedByKey.get(keyOf(record));
      if (!expected || !matchingRecord(record, expected)) fail(`Existing academic history conflicts: ${student.email}/${keyOf(record)}`);
    }
    const approvals = [...existingApprovals.filter((row) => idOf(row.student) === idOf(student)), ...(seededApproval ? [seededApproval] : [])];
    const standing = calculateStudentStanding({ student: { ...student, advisingReasons: [] }, majors, courses, terms, records: rows, approvals, asOf });
    if (standing.standingConfigurationIssues.length || !standing.advisingReasons.length) fail(`Cannot support advising classification for ${student.email}: ${standing.standingConfigurationIssues.join('; ')}`);
    // Check dependency consistency of every planned registration/result.
    for (const row of rows) {
      const course = courses.find((item) => idOf(item) === idOf(row.course));
      if (dependencyBlocks(course, termById.get(idOf(row.term)), rows, approvals, termById).length) fail(`History violates prerequisites/corequisites: ${student.email}/${course.code}`);
    }
    standings.push({ student, scenario, standing });
  }
  const existingKeys = new Set(existingRecords.map(keyOf));
  const newRecords = plannedRecords.filter((row) => !existingKeys.has(keyOf(row)));
  if (new Set(plannedRecords.map(keyOf)).size !== plannedRecords.length) fail('Duplicate records in planned history');
  const newApprovals = plannedApprovals.filter((row) => !existingApprovals.some((existing) => idOf(existing) === idOf(row)));
  return { students, newStudents, terms, newTerms, termUpdates, plannedRecords, newRecords, plannedApprovals, newApprovals, standings };
}
function matchingRecord(existing, expected) {
  if (existing.status !== expected.status || existing.grade !== expected.grade || existing.courseworkGrade !== expected.courseworkGrade) return false;
  const assessments = (rows) => (rows ?? []).map((row) => [row.attemptNumber, idOf(row.term), row.grade, new Date(row.recordedAt).toISOString()]);
  return JSON.stringify(assessments(existing.assessmentHistory)) === JSON.stringify(assessments(expected.assessmentHistory));
}
async function readSource(session = null) {
  const models = { users: User, courses: Course, terms: AcademicTerm, records: AcademicRecord, approvals: PrerequisiteApproval, majors: Major };
  const entries = [];
  if (session) for (const [name, Model] of Object.entries(models)) entries.push([name, await Model.find({}).sort({ _id: 1 }).session(session).lean()]);
  else entries.push(...await Promise.all(Object.entries(models).map(async ([name, Model]) => [name, await Model.find({}).sort({ _id: 1 }).lean()])));
  return Object.fromEntries(entries);
}
export function advisingRepairPreview(source, plan, asOf) {
  const courses = new Map(source.courses.map((row) => [idOf(row), row]));
  const terms = new Map(plan.terms.map((row) => [idOf(row), row]));
  const describe = (row) => ({ ...row, courseCode: courses.get(idOf(row.course))?.code,
    courseName: courses.get(idOf(row.course))?.name, termName: terms.get(idOf(row.term))?.name,
    originTermName: terms.get(idOf(row.originTerm ?? row.term))?.name,
    assessments: (row.assessmentHistory ?? []).map((item) => ({ ...item, termName: terms.get(idOf(item.term))?.name })) });
  const students = plan.standings.map(({ student, scenario, standing }) => ({
    id: idOf(student), studentId: student.studentId, name: student.fullName, email: student.email, currentSemester: student.currentSemester,
    scenario, before: { gpa: student.gpa ?? null, reasons: student.advisingReasons ?? [],
      records: source.records.filter((row) => idOf(row.student) === idOf(student)).map(describe) },
    after: { ...standing, records: plan.plannedRecords.filter((row) => idOf(row.student) === idOf(student)).map(describe) },
  }));
  const changes = { created: plan.newRecords.map(describe), updated: plan.recordUpdates.map(({ before, after }) => ({ before: describe(before), after: describe(after) })),
    deleted: plan.recordDeletes.map(describe), newTerms: plan.newTerms, termUpdates: plan.termUpdates, newApprovals: plan.newApprovals };
  return { version: 2, asOf: asOf.toISOString(), sourceHash: snapshotHash(source), planHash: snapshotHash({ students, changes, conflicts: plan.conflicts }),
    summary: { students: students.length, recordsCreated: plan.newRecords.length, recordsUpdated: plan.recordUpdates.length, recordsDeleted: plan.recordDeletes.length },
    conflicts: plan.conflicts, students, changes };
}
export async function runAdvisingRecordSeed({ apply = false, repairSeeded = false, reviewedPlan = null, log = console.log, asOf = new Date() } = {}) {
  const source = await readSource();
  const plan = repairSeeded ? buildAdvisingRepairPlan(source, buildAdvisingSeedPlan({ ...source, records: [] }, { asOf }), { asOf, seedTermValues })
    : buildAdvisingSeedPlan(source, { asOf });
  for (const term of [...plan.newTerms, ...plan.termUpdates]) await new AcademicTerm(term).validate();
  for (const row of plan.newRecords) await new AcademicRecord(row).validate();
  for (const { after } of plan.recordUpdates ?? []) await new AcademicRecord(after).validate();
  for (const student of plan.newStudents) await new User(student).validate();
  for (const approval of plan.newApprovals) await new PrerequisiteApproval(approval).validate();
  const changed = plan.standings.filter(({ student, standing }) => Object.keys(standingChanges(student, standing, { asOf })).length);
  const result = { applied: apply, students: plan.students.length, studentsCreated: plan.newStudents.length,
    termsCreated: plan.newTerms.length, termsUpdated: plan.termUpdates.length, recordsCreated: plan.newRecords.length,
    recordsUpdated: plan.recordUpdates?.length ?? 0, recordsDeleted: plan.recordDeletes?.length ?? 0,
    conflicts: plan.conflicts?.length ?? 0, approvalsCreated: plan.newApprovals.length, studentsUpdated: changed.length };
  log(`Advising students: ${result.students}; new Spring students: ${result.studentsCreated}; new terms: ${result.termsCreated}; calendar links: ${result.termsUpdated}; new records: ${result.recordsCreated}; approvals: ${result.approvalsCreated}; standing updates: ${result.studentsUpdated}.`);
  for (const { student, scenario, standing } of plan.standings) log(`${student.email} | ${student.studentId} | ${scenario} | GPA ${standing.gpa ?? 'none'} | ${standing.advisingReasons.join(', ')}`);
  const noChanges = !plan.newStudents.length && !plan.newTerms.length && !plan.termUpdates.length && !plan.newRecords.length
    && !plan.recordUpdates?.length && !plan.recordDeletes?.length && !plan.newApprovals.length && !changed.length;
  let reviewToken;
  if (repairSeeded) {
    const preview = advisingRepairPreview(source, plan, asOf);
    reviewToken = snapshotHash([preview.sourceHash, preview.planHash]);
    result.reviewToken = reviewToken;
    if (!apply) {
      const describe = (row) => `${row.courseCode} | ${row.termName} | origin ${row.originTermName} | ${row.status} | grade ${row.grade ?? 'none'} | coursework ${row.courseworkGrade ?? 'none'} | assessments ${row.assessments.map((item) => `${item.attemptNumber}:${item.grade}@${item.termName} (${new Date(item.recordedAt).toISOString()})`).join('; ') || 'none'}`;
      for (const student of preview.students) {
        log(`\n${student.studentId} — ${student.name} (${student.email}) — ${student.scenario}`);
        log(`BEFORE: GPA ${student.before.gpa ?? 'none'}; reasons ${student.before.reasons.join(', ') || 'none'}`);
        for (const row of student.before.records) log(`  ${describe(row)}`);
        log(`AFTER: GPA ${student.after.gpa ?? 'none'}; reasons ${student.after.advisingReasons.join(', ') || 'none'}`);
        for (const row of student.after.records) log(`  ${describe(row)}`);
        log(`Evidence: ${JSON.stringify(student.after.advisingEvidence)}`);
      }
      for (const conflict of preview.conflicts) log(`CONFLICT: ${JSON.stringify(conflict)}`);
      log(`Calendar/approval changes: ${JSON.stringify({ newTerms: preview.changes.newTerms, termUpdates: preview.changes.termUpdates, newApprovals: preview.changes.newApprovals })}`);
      log(`Records: ${result.recordsCreated} created, ${result.recordsUpdated} updated, ${result.recordsDeleted} removed; conflicts: ${result.conflicts}.`);
      log(`Review token: ${reviewToken}`);
      log('Preview only. Review the terminal output before running with --repair-seeded --apply --reviewed-plan=<token>.');
      return result;
    }
    if (plan.conflicts.length) fail(`Repair has ${plan.conflicts.length} protected-record conflict(s); no writes attempted. Review a fresh preview.`);
    if (noChanges) return result;
    if (reviewedPlan !== reviewToken) fail('Pass the review token from a current --repair-seeded preview using --reviewed-plan=<token>; no writes attempted');
  }
  if (!apply) { log('Preview only. Pass --apply to write the preflighted histories.'); return result; }
  if (noChanges) return result;
  await Promise.all([AcademicTerm.createIndexes(), AcademicRecord.createIndexes(), User.createIndexes(), PrerequisiteApproval.createIndexes()]);
  const signature = snapshotHash(source);
  await withAcademicRecordTransaction(async (session) => {
    const fresh = await readSource(session);
    if (snapshotHash(fresh) !== signature) fail('Database changed after preview; rerun the seed');
    const locked = new Map();
    for (const student of [...plan.students].sort((a, b) => idOf(a).localeCompare(idOf(b)))) {
      if (plan.newStudents.includes(student)) continue;
      locked.set(idOf(student), await lockStudentForAcademicRecords(student._id, session));
    }
    for (const student of plan.newStudents) {
      const user = new User(student); await user.save({ session }); locked.set(idOf(student), user);
    }
    if (repairSeeded) {
      for (const student of plan.students) {
        const studentRecords = source.records.filter((row) => idOf(row.student) === idOf(student));
        await User.updateOne({ _id: student._id }, { $push: { academicSeedSnapshots: {
          at: asOf, planHash: reviewToken, gpa: student.gpa ?? null, role: student.role,
          advisingReasons: student.advisingReasons ?? [], advisingEvidence: student.advisingEvidence ?? [],
          records: studentRecords, createdRecordIds: plan.newRecords.filter((row) => idOf(row.student) === idOf(student)).map((row) => row._id),
        } } }, { session, runValidators: true });
      }
    }
    if (plan.newTerms.length) await AcademicTerm.insertMany(plan.newTerms, { session });
    for (const term of plan.termUpdates) await AcademicTerm.updateOne({ _id: term._id },
      { $set: { makeupAttemptNumber: term.makeupAttemptNumber, makeupForTerms: term.makeupForTerms } }, { session, runValidators: true });
    if (plan.newRecords.length) await AcademicRecord.insertMany(plan.newRecords, { session });
    for (const { before, after } of plan.recordUpdates ?? []) await AcademicRecord.replaceOne({ _id: before._id },
      { ...after, createdAt: before.createdAt }, { session, runValidators: true });
    for (const row of plan.recordDeletes ?? []) await AcademicRecord.deleteOne({ _id: row._id }, { session });
    if (plan.newApprovals.length) await PrerequisiteApproval.insertMany(plan.newApprovals, { session });
    for (const { student, standing } of plan.standings) {
      // Placeholder seed labels are replaced; no advisor/request/schedule fields are touched.
      const copy = plain(locked.get(idOf(student)));
      const actual = await recalculateLockedStudentStanding(copy, session, { asOf, trigger: repairSeeded ? 'ADVISING_SEED_REPAIR' : 'ADVISING_SEED', resetManualReasons: !repairSeeded });
      if (JSON.stringify(actual.advisingReasons) !== JSON.stringify(standing.advisingReasons) || actual.gpa !== standing.gpa
        || actual.standingConfigurationIssues.length) fail('Standing changed during seed; transaction aborted');
    }
  });
  log('Advising histories and standing applied.');
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const reviewArguments = args.filter((arg) => arg.startsWith('--reviewed-plan='));
  if (reviewArguments.length > 1 || reviewArguments.some((arg) => !/^--reviewed-plan=[a-f0-9]{64}$/.test(arg))) {
    reportStandingError(new Error('Use one --reviewed-plan=<64-character token> from the repair preview'));
  } else {
    standingCommand((options) => runAdvisingRecordSeed({ ...options, repairSeeded: args.includes('--repair-seeded'), reviewedPlan: reviewArguments[0]?.slice('--reviewed-plan='.length) }),
      { args: args.filter((arg) => arg !== '--repair-seeded' && !arg.startsWith('--reviewed-plan=')) }).catch(reportStandingError);
  }
}

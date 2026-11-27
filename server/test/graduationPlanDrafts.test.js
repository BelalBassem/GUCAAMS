import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import graduationPlanRoutes from '../routes/graduationPlanRoutes.js';
import GraduationPlan from '../models/graduationPlanModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import User from '../models/userModel.js';
import Course from '../models/courseModel.js';
import Major from '../models/majorModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import AcademicTerm from '../models/termModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import {
  evaluatePlan, planningTerms, planRequirements, standardCreditLimit, termCreditLimits, usualCourseSeason, withBachelorTerm,
} from '../config/graduationPlanning.js';

// Run with: node --import ./test/noDatabase.js --test test/graduationPlanDrafts.test.js
const SECRET = 'graduation-plan-isolated-test-secret';
const id = (n) => String(n).padStart(24, 'a');
const MAJOR = id(1);
const ADVISOR = id(2);
const OTHER_ADVISOR = id(3);
const COORDINATOR = id(4);
const STUDENT = id(5);
const PLAN = id(6);
const course = (n, semester, extra = {}) => ({ _id: id(100 + n), code: `CSEN ${n}`, name: `Course ${n}`, courseType: 'CORE', isArchived: false,
  majors: [MAJOR], recommendedSemesters: [{ major: MAJOR, semester }], prerequisites: [], corequisites: [],
  lectureHours: 2, tutorialHours: 2, labHours: 0, ...extra });

test('plan terms start in the active planning term and follow calendar order', () => {
  const names = (active) => planningTerms(active)?.map((term) => term.name);
  assert.deepEqual(names('Winter 2026'), ['Winter 2026', 'Spring 2027', 'Summer Round 1 2027', 'Summer Round 2 2027']);
  assert.deepEqual(names('Spring 2027'), ['Spring 2027', 'Summer Round 1 2027', 'Summer Round 2 2027', 'Winter 2027']);
  assert.deepEqual(names('Spring Makeup 2027'), ['Summer Round 1 2027', 'Summer Round 2 2027', 'Winter 2027', 'Spring 2028']);
  assert.deepEqual(names('Summer Round 1 2027'), ['Summer Round 1 2027', 'Summer Round 2 2027', 'Winter 2027', 'Spring 2028']);
  assert.deepEqual(names('Summer Round 2 2027'), ['Summer Round 2 2027', 'Winter 2027', 'Spring 2028', 'Summer Round 1 2028']);
  assert.deepEqual(names('Summer Makeup 2027'), ['Winter 2027', 'Spring 2028', 'Summer Round 1 2028', 'Summer Round 2 2028']);
  assert.equal(planningTerms('Autumn 2026'), null);
});

test('#59 #83 plan terms: Winter and Spring up to 34 with extra hours, Summer rounds 10; probation gets no increase', () => {
  assert.deepEqual([3, 4, 5, 6, 7, 8, 10, 13].map((semester) => standardCreditLimit(semester, 'Good Standing')), [34, 34, 30, 30, 28, 24, 24, 24]);
  assert.deepEqual([3, 5, 7, 8].map((semester) => standardCreditLimit(semester, 'Probation')), [26, 23, 21, 18]);
  // The current term keeps its semester, later regular terms advance, and Summer stays on the preceding number.
  const limits = (academicStanding) => termCreditLimits(planningTerms('Winter 2026'), { currentSemester: 6, academicStanding }, 6)
    .map(({ name, semester, standardLimit, creditLimit }) => [name, semester, standardLimit, creditLimit]);
  assert.deepEqual(limits('Good Standing'), [['Winter 2026', 6, 30, 34], ['Spring 2027', 7, 28, 34],
    ['Summer Round 1 2027', 7, 10, 10], ['Summer Round 2 2027', 7, 10, 10]]);
  assert.deepEqual(limits('Probation'), [['Winter 2026', 6, 23, 23], ['Spring 2027', 7, 21, 21],
    ['Summer Round 1 2027', 7, 8, 8], ['Summer Round 2 2027', 7, 8, 8]]);
});

test('#103 a semester-12 student needing 20 hours in Winter and 33 in Spring has a valid plan with 9 extra hours in Spring', () => {
  const hours = (n, semester, lectureHours) => course(n, semester, { lectureHours, tutorialHours: 0 });
  const winter = [hours(1, 7, 6), hours(2, 7, 6), hours(3, 9, 4), hours(4, 9, 4)];
  const spring = [hours(5, 8, 6), hours(6, 8, 6), hours(7, 10, 6), hours(8, 10, 6), hours(9, 10, 6), hours(10, 10, 3)];
  const courses = [...winter, ...spring];
  const fixture = {
    terms: termCreditLimits(planningTerms('Summer Makeup 2027'), { currentSemester: 12, academicStanding: 'Good Standing' }),
    catalogue: new Map(courses.map((row) => [row._id, row])),
    requirements: planRequirements({ student: { major: MAJOR }, courses, records: [], electivesToRegister: 0 }),
    usualSeasonsByCourse: new Map(courses.map((row) => [row._id, usualCourseSeason(row, MAJOR)])),
  };
  const evaluation = evaluatePlan({ ...fixture, entries: [
    ...winter.map((row) => ({ course: row._id, term: 'Winter 2027' })), ...spring.map((row) => ({ course: row._id, term: 'Spring 2028' }))] });
  assert.deepEqual(evaluation.problems, []);
  assert.equal(evaluation.complete, true);
  assert.deepEqual(evaluation.terms.map((term) => [term.name, term.semester, term.plannedHours, term.standardLimit, term.creditLimit, term.extraHoursNeeded]), [
    ['Winter 2027', 13, 20, 24, 34, 0], ['Spring 2028', 14, 33, 24, 34, 9],
    ['Summer Round 1 2028', 14, 0, 10, 10, 0], ['Summer Round 2 2028', 14, 0, 10, 10, 0]]);

  // More than 34 hours cannot be planned, and a probation student stays within the reduced standard allowance
  const extra = hours(11, 10, 4);
  const over = { ...fixture, catalogue: new Map(fixture.catalogue).set(extra._id, extra),
    requirements: planRequirements({ student: { major: MAJOR }, courses: [...courses, extra], records: [], electivesToRegister: 0 }),
    usualSeasonsByCourse: new Map(fixture.usualSeasonsByCourse).set(extra._id, 'Spring') };
  assert.deepEqual(evaluatePlan({ ...over, entries: [...spring, extra].map((row) => ({ course: row._id, term: 'Spring 2028' })) })
    .problems.map((row) => row.message), ['Spring 2028 has 37 credit hours; the limit is 34']);
  const probation = { ...fixture, terms: termCreditLimits(planningTerms('Summer Makeup 2027'), { currentSemester: 12, academicStanding: 'Probation' }) };
  assert.deepEqual(evaluatePlan({ ...probation, entries: winter.map((row) => ({ course: row._id, term: 'Winter 2027' })) })
    .problems.map((row) => row.message), ['Winter 2027 has 20 credit hours; the limit is 18']);
});

test('#60 a bachelor-project term holds at most two core courses and two humanities, all as extra hours', () => {
  const [core1, core2, core3] = [1, 2, 3].map((n) => course(n, 9));
  const german = course(4, 9, { code: 'DE101', name: 'German I', courseType: 'HUMA' });
  const elective = course(5, 9, { courseType: 'ELECTIVE' });
  const courses = [core1, core2, core3, german, elective];
  const fixture = (academicStanding, bachelorTerm) => ({
    terms: withBachelorTerm(termCreditLimits(planningTerms('Spring Makeup 2027'), { currentSemester: 8, academicStanding }), bachelorTerm, academicStanding),
    bachelorTerm,
    catalogue: new Map(courses.map((row) => [row._id, row])),
    requirements: planRequirements({ student: { major: MAJOR }, courses, records: [], electivesToRegister: 1 }),
    usualSeasonsByCourse: new Map(courses.map((row) => [row._id, usualCourseSeason(row, MAJOR)])),
  });
  const inWinter = (...rows) => rows.map((row) => ({ course: row._id, term: 'Winter 2027' }));

  const plan = evaluatePlan({ ...fixture('Good Standing', 'Winter 2027'), entries: inWinter(core1, core2, german) });
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.terms.map((term) => [term.name, term.bachelorProject, term.plannedHours, term.standardLimit, term.creditLimit, term.extraHoursNeeded]), [
    ['Summer Round 1 2027', false, 0, 10, 10, 0], ['Summer Round 2 2027', false, 0, 10, 10, 0],
    ['Winter 2027', true, 12, 0, 24, 12], ['Spring 2028', false, 0, 24, 34, 0]]);

  const issue = (standing, bachelorTerm, rows) => evaluatePlan({ ...fixture(standing, bachelorTerm), entries: inWinter(...rows) })
    .problems.map((row) => [row.code, row.message]);
  assert.deepEqual(issue('Good Standing', 'Winter 2027', [core1, core2, core3]),
    [['BACHELOR_COURSES', 'Winter 2027: Choose at most two core courses and two humanities with the bachelor project.']]);
  assert.deepEqual(issue('Good Standing', 'Winter 2027', [core1, elective]),
    [['BACHELOR_COURSES', 'Winter 2027: Choose core courses or the specified bachelor-project humanities.']]);
  assert.deepEqual(issue('Good Standing', 'Summer Round 1 2027', [core1]),
    [['BACHELOR_TERM', 'The bachelor project can only be planned in a Winter or Spring term']]);
  assert.equal(issue('Good Standing', 'Spring 2026', [core1])[0][0], 'BACHELOR_TERM');
  // The courses with the project are extra hours, which a probation student cannot receive (#83)
  assert.deepEqual(issue('Probation', 'Winter 2027', [core1]), [['CREDIT_LIMIT', 'Winter 2027 has 4 credit hours; the limit is 0']]);
  assert.deepEqual(issue('Probation', 'Winter 2027', []), []);
});

test('the regular season follows the student major’s recommended semester for core courses and electives', () => {
  const otherMajor = id(99);
  const shared = course(1, 5, { majors: [MAJOR, otherMajor], recommendedSemesters: [
    { major: MAJOR, semester: 5 }, { major: otherMajor, semester: 6 },
  ] });
  assert.equal(usualCourseSeason(shared, MAJOR), 'Winter');
  assert.equal(usualCourseSeason(shared, otherMajor), 'Spring');
  assert.equal(usualCourseSeason(shared, id(98)), null);
  assert.equal(usualCourseSeason(course(6, 9, { courseType: 'ELECTIVE' }), MAJOR), 'Winter');
  assert.equal(usualCourseSeason(course(7, 10, { courseType: 'ELECTIVE' }), MAJOR), 'Spring');
});

test('the plan covers unpassed curriculum courses that are not being taken now; electives are pooled', () => {
  const [open, passed, failed, current, archived, elective, otherMajor] = [
    course(1, 9), course(2, 7), course(3, 7), course(4, 9), course(5, 8, { isArchived: true }),
    course(6, 9, { courseType: 'ELECTIVE' }), course(7, 9, { majors: [id(99)], recommendedSemesters: [{ major: id(99), semester: 9 }] })];
  const records = [{ course: passed._id, status: 'completed', grade: 'B' }, { course: failed._id, status: 'completed', grade: 'F' },
    { course: current._id, status: 'in-progress' }];
  const requirements = planRequirements({ student: { major: MAJOR }, courses: [open, passed, failed, current, archived, elective, otherMajor],
    records, electivesToRegister: 2 });
  assert.deepEqual(requirements.required.map((row) => row.code), ['CSEN 1', 'CSEN 3']);
  assert.deepEqual(requirements.electiveOptions.map((row) => row.code), ['CSEN 6']);
  assert.equal(requirements.electiveSlots, 2);
});

function evaluationFixture() {
  const basics = course(1, 9);
  const advanced = course(2, 9, { prerequisites: [id(101)] });
  const lab = course(3, 10, { corequisites: [id(102)] });
  const passed = course(4, 7);
  const failed = course(5, 7, { prerequisites: [id(104)] });
  const elective = course(6, 9, { courseType: 'ELECTIVE' });
  const courses = [basics, advanced, lab, passed, failed, elective];
  const records = [{ course: passed._id, status: 'completed', grade: 'A' }, { course: failed._id, status: 'completed', grade: 'FF' }];
  const terms = termCreditLimits(planningTerms('Spring Makeup 2027'), { currentSemester: 8, academicStanding: 'Good Standing' });
  return {
    terms, courses,
    requirements: planRequirements({ student: { major: MAJOR }, courses, records, electivesToRegister: 1 }),
    catalogue: new Map(courses.map((row) => [row._id, row])),
    usualSeasonsByCourse: new Map(courses.map((row) => [row._id, usualCourseSeason(row, MAJOR)])),
  };
}
const place = (pairs) => pairs.map(([n, term]) => ({ course: id(100 + n), term }));
const codes = (evaluation) => evaluation.problems.map((row) => row.code);

test('#103 a complete plan respects seasons, prerequisite order, corequisites and credit limits', () => {
  const fixture = evaluationFixture();
  // Terms: Summer Round 1 2027, Summer Round 2 2027, Winter 2027, Spring 2028
  const evaluation = evaluatePlan({ ...fixture, entries: place([[1, 'Summer Round 1 2027'], [2, 'Winter 2027'], [5, 'Winter 2027'], [6, 'Winter 2027'], [3, 'Spring 2028']]) });
  assert.deepEqual(evaluation.problems, []);
  assert.deepEqual(evaluation.missing, []);
  assert.equal(evaluation.complete, true);
  assert.deepEqual(evaluation.terms.map((term) => [term.name, term.plannedHours, term.creditLimit]),
    [['Summer Round 1 2027', 4, 10], ['Summer Round 2 2027', 0, 10], ['Winter 2027', 12, 34], ['Spring 2028', 4, 34]]);
});

test('#103 placements in the wrong season, before a prerequisite or over the limit are problems', () => {
  const fixture = evaluationFixture();
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: place([[2, 'Spring 2028']]) })), ['SEASON', 'PREREQUISITE']);
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: place([[1, 'Summer Round 2 2027']]) })), []);
  // Same term as its prerequisite is not "after" it
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: place([[1, 'Winter 2027'], [2, 'Winter 2027']]) })), ['PREREQUISITE']);
  // A corequisite may be in the same term, not later
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: place([[1, 'Summer Round 1 2027'], [2, 'Winter 2027'], [3, 'Spring 2028']]) })), []);
  const lateCorequisite = { ...fixture, catalogue: new Map(fixture.catalogue), requirements: { ...fixture.requirements,
    required: fixture.requirements.required.map((row) => row.code === 'CSEN 3' ? { ...row, recommendedSemesters: [{ major: MAJOR, semester: 9 }] } : row) } };
  lateCorequisite.usualSeasonsByCourse = new Map(fixture.usualSeasonsByCourse).set(id(103), 'Winter');
  lateCorequisite.usualSeasonsByCourse.set(id(102), 'Spring');
  assert.deepEqual(codes(evaluatePlan({ ...lateCorequisite, entries: place([[1, 'Summer Round 1 2027'], [3, 'Winter 2027'], [2, 'Spring 2028']]) })), ['COREQUISITE']);
  const tight = { ...fixture, terms: fixture.terms.map((term) => ({ ...term, creditLimit: 8 })) };
  assert.deepEqual(codes(evaluatePlan({ ...tight, entries: place([[1, 'Summer Round 1 2027'], [2, 'Winter 2027'], [5, 'Winter 2027'], [6, 'Winter 2027']]) })), ['CREDIT_LIMIT']);
});

test('#103 unknown terms, duplicates, courses that are not remaining and extra electives are problems', () => {
  const fixture = evaluationFixture();
  const second = course(7, 9, { courseType: 'ELECTIVE' });
  fixture.requirements.electiveOptions.push(second);
  fixture.usualSeasonsByCourse.set(second._id, 'Winter');
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: [
    ...place([[1, 'Winter 2026'], [1, 'Summer Round 1 2027'], [1, 'Summer Round 1 2027'], [4, 'Winter 2027'], [6, 'Winter 2027'], [7, 'Winter 2027']]),
    { course: id(999), term: 'Winter 2027' }] })), ['UNKNOWN_TERM', 'DUPLICATE', 'NOT_REMAINING', 'NOT_REMAINING', 'TOO_MANY_ELECTIVES']);
});

test('#106 an unfinished plan lists what is missing; an approved exit exam replaces its course', () => {
  const fixture = evaluationFixture();
  const partial = evaluatePlan({ ...fixture, entries: place([[1, 'Summer Round 1 2027']]) });
  assert.deepEqual(partial.problems, []);
  assert.deepEqual(partial.missing.map((row) => row.code), ['CSEN 2', 'CSEN 3', 'CSEN 5']);
  assert.deepEqual(partial.electives, { required: 1, planned: 0 });
  assert.equal(partial.complete, false);
  const withExam = evaluatePlan({ ...fixture, exitExamCourseId: id(105),
    entries: place([[1, 'Summer Round 1 2027'], [2, 'Winter 2027'], [6, 'Winter 2027'], [3, 'Spring 2028']]) });
  assert.deepEqual(withExam.missing, []);
  assert.equal(withExam.complete, true);
});

// A chainable, awaitable stand-in for a Mongoose query
function query(result) {
  const chain = { select: () => chain, sort: () => chain, populate: () => chain, lean: () => chain,
    then: (resolve, reject) => Promise.resolve(typeof result === 'function' ? result() : result).then(resolve, reject) };
  return chain;
}

function setup(t) {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = SECRET;
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const forbidden = () => { throw new Error('Database access is forbidden in graduation-plan tests'); };
  t.mock.method(mongoose.Query.prototype, 'exec', forbidden);
  t.mock.method(mongoose.Model.prototype, 'save', forbidden);

  // Student in semester 9: CSEN 1 (sem 9, Winter), CSEN 2 (sem 10, Spring, needs passed CSEN 3), CSEN 4 failed (sem 7, Winter),
  // One elective slot (CSEN 6). The four terms start at Winter 2026.
  const courses = [course(1, 9), course(2, 10, { prerequisites: [id(103)] }), course(3, 7), course(4, 7),
    course(6, 9, { courseType: 'ELECTIVE' })];
  const state = {
    users: {
      [ADVISOR]: { _id: ADVISOR, role: 'advisor' },
      [OTHER_ADVISOR]: { _id: OTHER_ADVISOR, role: 'advisor' },
      [COORDINATOR]: { _id: COORDINATOR, role: 'coordinator' },
      [STUDENT]: { _id: STUDENT, role: 'advising_student', major: MAJOR, currentSemester: 9, academicStanding: 'Good Standing',
        assignedAdvisor: ADVISOR, fullName: 'Student', email: 'student@student.guc.edu.eg', studentId: '58-1234' },
    },
    courses,
    records: [{ course: id(103), status: 'completed', grade: 'B' }, { course: id(104), status: 'completed', grade: 'F' }],
    plans: [], created: [], updates: [], deleted: [], listed: [], userSearches: [], userUpdates: [], transactions: 0,
    exitExam: null, offerings: [],
    activeTerm: { _id: id(20), name: 'Winter 2026' },
    terms: [{ _id: id(21), name: 'Summer Round 1 2027' }, { _id: id(22), name: 'Summer Round 2 2027' },
      { _id: id(23), name: 'Summer Round 1 2026' }],
  };
  for (const user of Object.values(state.users)) Object.assign(user, { isActive: true, tokenVersion: 0 });

  t.mock.method(User, 'findById', (userId) => query(state.users[String(userId)] ?? null));
  t.mock.method(AcademicTerm, 'findOne', () => query(state.activeTerm));
  t.mock.method(AcademicTerm, 'find', (filter) => query(state.terms.filter((term) => filter.name.$in.includes(term.name))));
  t.mock.method(Course, 'find', (filter) => {
    assert.deepEqual(filter, { majors: MAJOR });
    return query(state.courses);
  });
  t.mock.method(AcademicRecord, 'find', () => query(state.records));
  t.mock.method(Major, 'findById', () => query({ requiredElectivesBySemester: [{ semester: 9, count: 1 }, { semester: 10, count: 0 }] }));
  t.mock.method(CourseOffering, 'find', (filter) => {
    assert.equal(filter.publicationStatus, 'published');
    return query(state.offerings.filter((row) => row.publicationStatus === 'published'
      && filter.course.$in.includes(row.course) && filter.term.$in.includes(row.term)));
  });
  const session = { async withTransaction(work) { state.transactions += 1; return work(); }, async endSession() {} };
  t.mock.method(mongoose, 'startSession', async () => session);
  t.mock.method(User, 'updateOne', async (filter, update, options) => {
    state.userUpdates.push({ filter, update, inSession: options?.session === session });
    return { modifiedCount: 1 };
  });
  t.mock.method(ExitExamRequest, 'findOne', () => query(state.exitExam));
  t.mock.method(User, 'find', (filter) => {
    state.userSearches.push(filter);
    return { distinct: async () => (filter.role === 'advisor' ? [ADVISOR] : [STUDENT]) };
  });
  const planById = (planId) => state.plans.find((plan) => plan._id === String(planId)) ?? null;
  const statusMatches = (status, wanted) => !wanted || (wanted.$in ? wanted.$in.includes(status) : status === wanted);
  const studentPlans = (filter) => state.plans.filter((plan) => plan.student === String(filter.student) && statusMatches(plan.status, filter.status));
  t.mock.method(GraduationPlan, 'exists', async (filter) => studentPlans(filter).length > 0);
  t.mock.method(GraduationPlan, 'findOne', (filter) => query(studentPlans(filter)[0] ?? null));
  t.mock.method(GraduationPlan, 'findById', (planId) => query(planById(planId)));
  t.mock.method(GraduationPlan, 'create', async (doc) => {
    state.created.push(doc);
    return { _id: PLAN, ...doc, status: 'DRAFT' };
  });
  // Applies $set, $push and $unset to the stored plan when the filter still matches
  t.mock.method(GraduationPlan, 'findOneAndUpdate', (filter, update) => {
    state.updates.push({ filter, update });
    const plan = planById(filter._id);
    if (!plan || plan.status !== filter.status || (filter.advisor && plan.advisor !== String(filter.advisor))) return query(null);
    Object.assign(plan, update.$set);
    if (update.$push?.reviews) plan.reviews = [...(plan.reviews ?? []), update.$push.reviews];
    for (const field of Object.keys(update.$unset ?? {})) delete plan[field];
    return query({ ...plan });
  });
  t.mock.method(GraduationPlan, 'deleteOne', async (filter) => {
    state.deleted.push(filter);
    return { deletedCount: planById(filter._id)?.status === filter.status ? 1 : 0 };
  });
  t.mock.method(GraduationPlan, 'find', (filter) => {
    state.listFilter = filter;
    return query(state.listed);
  });

  const app = express();
  app.use(express.json());
  app.use('/api/graduation-plans', graduationPlanRoutes);
  app.use((err, req, res, next) => res.status(err.status ?? 500).json({ error: err.message }));
  const server = app.listen(0);
  t.after(() => server.close());
  const call = async (userId, method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/graduation-plans${path}`, {
      method,
      headers: { authorization: `Bearer ${jwt.sign({ sub: userId, ver: 0 }, SECRET)}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  };
  return { state, call };
}
const entries = (pairs) => pairs.map(([n, term]) => ({ courseId: id(100 + n), term }));
const COMPLETE = entries([[2, 'Spring 2027'], [1, 'Winter 2027'], [4, 'Winter 2027'], [6, 'Winter 2027']]);
const NEW_COMPLETE = COMPLETE.map((entry) => ({ ...entry, term: entry.term === 'Winter 2027' ? 'Winter 2026' : entry.term }));
const draft = (extra = {}) => ({ _id: PLAN, student: STUDENT, advisor: ADVISOR, status: 'DRAFT',
  terms: ['Spring 2027', 'Summer Round 1 2027', 'Summer Round 2 2027', 'Winter 2027'], entries: [], ...extra });

// The route tests stub GraduationPlan.create, so this runs the model's own validation on what
// planningTerms produces (a three-term check once rejected every new plan).
test('#103 a saved plan holds the four planning terms', () => {
  const terms = planningTerms('Winter 2026').map((term) => term.name);
  assert.deepEqual(terms, ['Winter 2026', 'Spring 2027', 'Summer Round 1 2027', 'Summer Round 2 2027']);
  assert.equal(new GraduationPlan(draft({ terms })).validateSync(), undefined);
  const short = new GraduationPlan(draft({ terms: terms.slice(0, 3) })).validateSync();
  assert.equal(short?.errors.terms.message, 'A plan has four terms');
});

test('#103 the assigned advisor sees what the plan must cover and where each course may go', async (t) => {
  const { call } = setup(t);
  const { status, body } = await call(ADVISOR, 'GET', `/options/${STUDENT}`);
  assert.equal(status, 200);
  assert.deepEqual(body.terms.map((term) => [term.name, term.semester, term.creditLimit]),
    [['Winter 2026', 9, 34], ['Spring 2027', 10, 34], ['Summer Round 1 2027', 10, 10], ['Summer Round 2 2027', 10, 10]]);
  assert.deepEqual(body.requiredCourses.map((row) => [row.code, row.usualSeason, row.prerequisites]),
    [['CSEN 1', 'Winter', []], ['CSEN 2', 'Spring', ['CSEN 3']], ['CSEN 4', 'Winter', []]]);
  assert.deepEqual(body.electiveOptions.map((row) => row.code), ['CSEN 6']);
  assert.equal(body.electiveSlots, 1);
  assert.equal(body.existingPlan, null);
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/options/${STUDENT}`)).status, 403);
  assert.equal((await call(COORDINATOR, 'GET', `/options/${STUDENT}`)).status, 403);
});

test('regular placements use the catalogue without published offerings', async (t) => {
  const { state, call } = setup(t);
  state.offerings.push({ course: id(101), term: id(24), publicationStatus: 'published' });
  state.terms.push({ _id: id(24), name: 'Spring 2027' });
  assert.equal((await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[1, 'Winter 2026']]) })).status, 201);
  assert.equal((await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[1, 'Spring 2027']]) })).body.problems[0].code, 'SEASON');
});

test('new plans start blank and retain their original term and semester after a rollover', async (t) => {
  const { state, call } = setup(t);
  state.records.push(
    { course: id(101), term: state.activeTerm._id, status: 'in-progress' },
    { course: id(106), term: state.activeTerm._id, status: 'in-progress' },
  );
  state.courses.find((row) => row._id === id(102)).prerequisites = [id(101)];

  const options = await call(ADVISOR, 'GET', `/options/${STUDENT}`);
  assert.ok(options.body.requiredCourses.some((row) => row.id === id(101)));
  assert.deepEqual(options.body.electiveOptions.map((row) => row.id), [id(106)]);
  assert.equal(options.body.electiveSlots, 1);
  const blank = await call(ADVISOR, 'POST', '/', { studentId: STUDENT });
  assert.equal(blank.status, 201);
  assert.deepEqual(blank.body.entries, []);
  assert.deepEqual(blank.body.terms.map((term) => term.plannedHours), [0, 0, 0, 0]);
  const withoutPrerequisite = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[2, 'Spring 2027']]) });
  assert.equal(withoutPrerequisite.body.problems[0].code, 'PREREQUISITE');

  const complete = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: NEW_COMPLETE });
  assert.equal(complete.status, 201);
  assert.equal(complete.body.complete, true);
  assert.deepEqual(complete.body.terms.map((term) => term.plannedHours), [12, 4, 0, 0]);
  state.plans.push(draft(state.created.at(-1)));
  state.activeTerm = { _id: id(24), name: 'Spring 2027' };
  state.users[STUDENT].currentSemester = 10;
  const reopened = await call(ADVISOR, 'GET', `/options/${STUDENT}`);
  assert.deepEqual(reopened.body.terms.map(({ name, semester }) => [name, semester]),
    [['Winter 2026', 9], ['Spring 2027', 10], ['Summer Round 1 2027', 10], ['Summer Round 2 2027', 10]]);
  assert.ok(reopened.body.requiredCourses.some((row) => row.id === id(101)));
  assert.equal((await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: NEW_COMPLETE })).status, 200);
});

test('unconfirmed Summer placements can be accepted and are confirmed by publication in the exact term', async (t) => {
  const { state, call } = setup(t);
  state.offerings.push(
    { course: id(101), term: id(23), publicationStatus: 'published' },
    { course: id(101), term: id(22), publicationStatus: 'published' },
    { course: id(102), term: id(21), publicationStatus: 'published' },
  );
  const target = state.terms.shift();
  const summerPlacement = NEW_COMPLETE.map((entry) => entry.courseId === id(101) ? { ...entry, term: target.name } : entry);
  const confirmation = (result) => result.body.entries.find((row) => row.course.id === id(101)).summerOfferingConfirmed;
  const created = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: summerPlacement });
  assert.equal(created.status, 201);
  assert.equal(created.body.complete, true);
  assert.equal(confirmation(created), false);
  state.plans.push(draft(state.created.at(-1)));

  state.terms.push(target);
  const draftOffering = { course: id(101), term: target._id, publicationStatus: 'draft' };
  state.offerings.push(draftOffering);
  const options = await call(ADVISOR, 'GET', `/options/${STUDENT}`);
  assert.deepEqual(options.body.requiredCourses.find((row) => row.id === id(101)).confirmedSummerTerms, ['Summer Round 2 2027']);
  assert.equal(confirmation(await call(ADVISOR, 'POST', `/${PLAN}/submit`)), false);
  assert.equal(confirmation(await call(COORDINATOR, 'GET', `/${PLAN}`)), false);
  const accepted = await call(COORDINATOR, 'PATCH', `/${PLAN}/decision`, { decision: 'ACCEPTED', responseNote: 'Summer offering pending' });
  assert.equal(accepted.status, 200);
  assert.equal(confirmation(accepted), false);
  assert.equal(state.userUpdates[0].update.$set.graduatingWithinOneYear, true);
  assert.equal(confirmation(await call(STUDENT, 'GET', '/me')), false);

  draftOffering.publicationStatus = 'published';
  const refreshed = await call(STUDENT, 'GET', '/me');
  assert.equal(refreshed.body.status, 'ACCEPTED');
  assert.equal(confirmation(refreshed), true);
});

test('#103 #106 the assigned advisor creates a private draft, finished or not', async (t) => {
  const { state, call } = setup(t);
  const { status, body } = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[1, 'Winter 2026']]) });
  assert.equal(status, 201);
  assert.equal(body.status, 'DRAFT');
  assert.equal(body.complete, false);
  assert.deepEqual(body.missing.map((row) => row.code), ['CSEN 2', 'CSEN 4']);
  assert.deepEqual(state.created, [{ student: STUDENT, advisor: ADVISOR,
    terms: ['Winter 2026', 'Spring 2027', 'Summer Round 1 2027', 'Summer Round 2 2027'], entries: [{ course: id(101), term: 'Winter 2026' }],
    firstTermSemester: 9, includedActiveTerm: state.activeTerm._id, bachelorTerm: null }]);

  const full = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: NEW_COMPLETE });
  assert.equal(full.status, 201);
  assert.equal(full.body.complete, true);
  assert.deepEqual(full.body.terms.map((term) => term.plannedHours), [12, 4, 0, 0]);
});

test('#103 a draft with an invalid placement is not saved', async (t) => {
  const { state, call } = setup(t);
  const { status, body } = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[1, 'Spring 2027']]) });
  assert.equal(status, 400);
  assert.equal(body.problems[0].code, 'SEASON');
  assert.match(body.error, /CSEN 1 is usually offered in Winter/);
  assert.equal((await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[3, 'Winter 2026']]) })).body.problems[0].code, 'NOT_REMAINING');
  assert.equal((await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: [{ courseId: 'nope', term: 'Winter 2027' }] })).status, 400);
  assert.equal((await call(OTHER_ADVISOR, 'POST', '/', { studentId: STUDENT })).status, 403);
  assert.equal((await call(STUDENT, 'POST', '/', { studentId: STUDENT })).status, 403);
  state.plans.push(draft({ advisor: OTHER_ADVISOR }));
  assert.equal((await call(ADVISOR, 'POST', '/', { studentId: STUDENT })).status, 409);
  assert.equal(state.created.length, 0);
});

test('#104 the creating advisor updates a draft; a submitted plan cannot be updated', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft());
  const { status, body } = await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE });
  assert.equal(status, 200);
  assert.equal(body.complete, true);
  assert.deepEqual(state.updates[0].filter, { _id: PLAN, status: 'DRAFT' });
  assert.equal(state.updates[0].update.$set.advisor, ADVISOR);
  assert.equal((await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: entries([[2, 'Winter 2027']]) })).status, 400);
  assert.equal((await call(ADVISOR, 'PUT', `/${PLAN}`, {})).status, 400);
  // Drafts are private: another advisor cannot find it
  assert.equal((await call(OTHER_ADVISOR, 'PUT', `/${PLAN}`, { entries: [] })).status, 404);
  state.plans[0].status = 'SUBMITTED';
  const submitted = await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE });
  assert.equal(submitted.status, 409);
  assert.match(submitted.body.error, /Only a draft/);
  assert.equal(state.updates.length, 1);
});

test('#105 the creating advisor deletes a draft; a submitted plan cannot be deleted', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft({ status: 'SUBMITTED' }));
  assert.equal((await call(ADVISOR, 'DELETE', `/${PLAN}`)).status, 409);
  assert.equal((await call(OTHER_ADVISOR, 'DELETE', `/${PLAN}`)).status, 404);
  state.plans[0].status = 'DRAFT';
  assert.equal((await call(ADVISOR, 'DELETE', `/${PLAN}`)).status, 204);
  assert.deepEqual(state.deleted.at(-1), { _id: PLAN, status: 'DRAFT' });
});

test('#106 a draft is visible only to the advisor who created it', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft({ entries: [{ course: id(101), term: 'Winter 2027' }] }));
  const own = await call(ADVISOR, 'GET', `/${PLAN}`);
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.entries, [{ term: 'Winter 2027', summerOfferingConfirmed: null,
    course: { id: id(101), code: 'CSEN 1', name: 'Course 1', creditHours: 4 } }]);
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/${PLAN}`)).status, 404);
  assert.equal((await call(COORDINATOR, 'GET', `/${PLAN}`)).status, 404);
  assert.equal((await call(STUDENT, 'GET', `/${PLAN}`)).status, 403);
  assert.equal((await call(ADVISOR, 'GET', '/drafts')).status, 200);
  assert.deepEqual(state.listFilter, { student: { $in: [STUDENT] }, status: 'DRAFT' });
  assert.deepEqual(state.userSearches.at(-1), { role: 'advising_student', assignedAdvisor: ADVISOR });
});

// The complete plan as it is stored
const STORED_COMPLETE = COMPLETE.map((entry) => ({ course: entry.courseId, term: entry.term }));

test('#107 the creating advisor submits a complete draft, which then becomes read-only', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft({ entries: STORED_COMPLETE }));
  assert.equal((await call(OTHER_ADVISOR, 'POST', `/${PLAN}/submit`)).status, 404);
  assert.equal((await call(COORDINATOR, 'POST', `/${PLAN}/submit`)).status, 403);
  const { status, body } = await call(ADVISOR, 'POST', `/${PLAN}/submit`);
  assert.equal(status, 200);
  assert.equal(body.status, 'SUBMITTED');
  assert.ok(body.submittedAt);
  assert.deepEqual(state.updates[0].filter, { _id: PLAN, status: 'DRAFT' });
  assert.equal(state.updates[0].update.$set.status, 'SUBMITTED');
  assert.equal(state.updates[0].update.$set.advisor, ADVISOR);
  for (const [method, path, body] of [['POST', `/${PLAN}/submit`], ['PUT', `/${PLAN}`, { entries: COMPLETE }], ['DELETE', `/${PLAN}`]]) {
    assert.equal((await call(ADVISOR, method, path, body)).status, 409);
  }
});

test('#107 an incomplete or invalid draft cannot be submitted; an approved exit exam covers its course', async (t) => {
  const { state, call } = setup(t);
  // CSEN 4 (failed) and the elective are not placed
  state.plans.push(draft({ entries: STORED_COMPLETE.filter((entry) => ![id(104), id(106)].includes(entry.course)) }));
  const incomplete = await call(ADVISOR, 'POST', `/${PLAN}/submit`);
  assert.equal(incomplete.status, 409);
  assert.equal(incomplete.body.error, 'The plan is not complete: place CSEN 4 and plan 1 more elective');
  assert.deepEqual(incomplete.body.missing.map((row) => row.code), ['CSEN 4']);

  state.plans[0].entries.push({ course: id(106), term: 'Winter 2027' });
  state.exitExam = { course: id(104) };
  assert.equal((await call(ADVISOR, 'POST', `/${PLAN}/submit`)).status, 200);

  // The student's results changed since the draft was saved: CSEN 1 was passed meanwhile
  state.plans[0] = draft({ entries: STORED_COMPLETE });
  state.records.push({ course: id(101), status: 'completed', grade: 'A' });
  const invalid = await call(ADVISOR, 'POST', `/${PLAN}/submit`);
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.problems[0].code, 'NOT_REMAINING');
  assert.equal(state.plans[0].status, 'DRAFT');
});

test('#110 #111 #112 advisors list the plans they submitted; the Coordinator filters and searches all of them', async (t) => {
  const { state, call } = setup(t);
  // 22:30 UTC on 9 November is already 10 November in Cairo (UTC+2)
  state.listed = [
    { ...draft({ _id: id(61), status: 'SUBMITTED', submittedAt: new Date('2026-11-09T22:30:00Z') }), student: { _id: STUDENT, studentId: '58-1234' } },
    { ...draft({ _id: id(62), status: 'ACCEPTED', submittedAt: new Date('2026-11-01T10:00:00Z') }), advisor: { _id: OTHER_ADVISOR, fullName: 'Other', email: 'other@guc.edu.eg' } },
  ];
  const own = await call(ADVISOR, 'GET', `/?advisorId=${OTHER_ADVISOR}`);
  assert.equal(own.status, 200);
  assert.deepEqual(state.listFilter, { $and: [{ status: { $in: ['SUBMITTED', 'ACCEPTED'] } }, { advisor: ADVISOR }] });
  assert.equal(own.body.plans.length, 2);

  const filtered = await call(COORDINATOR, 'GET', `/?status=SUBMITTED&advisorId=${ADVISOR}&search=58-12&submittedFrom=2026-11-10&submittedTo=2026-11-10`);
  assert.equal(filtered.status, 200);
  assert.deepEqual(filtered.body.plans.map((plan) => [plan.id, plan.student.studentId, plan.submittedAt]), [[id(61), '58-1234', '2026-11-09T22:30:00.000Z']]);
  const [status, advisor, search] = state.listFilter.$and;
  assert.deepEqual([status, advisor], [{ status: 'SUBMITTED' }, { advisor: ADVISOR }]);
  assert.deepEqual(search, { $or: [{ student: { $in: [STUDENT] } }, { advisor: { $in: [ADVISOR] } }] });
  assert.deepEqual(state.userSearches.map((filter) => filter.role), ['advising_student', 'advisor']);
  assert.deepEqual(state.userSearches[0].studentId, /58-12/i);

  assert.equal((await call(COORDINATOR, 'GET', '/?status=')).status, 200);
  assert.deepEqual(state.listFilter.$and, [{ status: { $in: ['SUBMITTED', 'ACCEPTED'] } }]);
  assert.equal((await call(COORDINATOR, 'GET', '/?status=DRAFT')).status, 400);
  assert.equal((await call(COORDINATOR, 'GET', '/?submittedFrom=10-11-2026')).status, 400);
  assert.equal((await call(COORDINATOR, 'GET', '/?submittedFrom=2026-11-11&submittedTo=2026-11-10')).status, 400);
  assert.equal((await call(STUDENT, 'GET', '/')).status, 403);
});

test('#110 the Coordinator opens a submitted plan, never a draft', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft({ status: 'SUBMITTED', entries: STORED_COMPLETE, submittedAt: new Date() }));
  const opened = await call(COORDINATOR, 'GET', `/${PLAN}`);
  assert.equal(opened.status, 200);
  assert.equal(opened.body.complete, true);
  assert.equal((await call(ADVISOR, 'GET', `/${PLAN}`)).status, 200);
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/${PLAN}`)).status, 404);
  assert.equal((await call(COORDINATOR, 'GET', '/nope')).status, 404);
});

test('#113 a rejected plan returns to its advisor as a draft with the note; an accepted plan is final', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft({ status: 'SUBMITTED', entries: STORED_COMPLETE, submittedAt: new Date() }));
  assert.equal((await call(ADVISOR, 'PATCH', `/${PLAN}/decision`, { decision: 'ACCEPTED', responseNote: 'ok' })).status, 403);
  assert.equal((await call(COORDINATOR, 'PATCH', `/${PLAN}/decision`, { decision: 'REJECTED' })).status, 400);
  assert.equal((await call(COORDINATOR, 'PATCH', `/${PLAN}/decision`, { decision: 'DRAFT', responseNote: 'x' })).status, 400);
  assert.equal((await call(COORDINATOR, 'PATCH', `/${id(99)}/decision`, { decision: 'REJECTED', responseNote: 'x' })).status, 404);

  const rejected = await call(COORDINATOR, 'PATCH', `/${PLAN}/decision`, { decision: 'REJECTED', responseNote: 'Move CSEN 4 to Spring' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.status, 'DRAFT');
  assert.equal(rejected.body.submittedAt, null);
  assert.deepEqual(rejected.body.reviews.map((review) => [review.decision, review.note]), [['REJECTED', 'Move CSEN 4 to Spring']]);
  assert.deepEqual(state.updates[0].filter, { _id: PLAN, status: 'SUBMITTED' });
  assert.deepEqual(state.userUpdates, []);
  // Back to a private draft: the Coordinator no longer sees it, the advisor can change and resubmit it
  assert.equal((await call(COORDINATOR, 'GET', `/${PLAN}`)).status, 404);
  assert.equal((await call(COORDINATOR, 'PATCH', `/${PLAN}/decision`, { decision: 'ACCEPTED', responseNote: 'x' })).status, 404);
  assert.equal((await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE })).status, 200);
  assert.equal((await call(ADVISOR, 'POST', `/${PLAN}/submit`)).status, 200);

  const accepted = await call(COORDINATOR, 'PATCH', `/${PLAN}/decision`, { decision: 'ACCEPTED', responseNote: 'Fine' });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.status, 'ACCEPTED');
  assert.equal(accepted.body.reviews.length, 2);
  // Acceptance confirms graduation within one year, in the same transaction as the decision (#83)
  assert.deepEqual(state.userUpdates, [{ filter: { _id: STUDENT }, update: { $set: { graduatingWithinOneYear: true } }, inSession: true }]);
  assert.equal(state.transactions, 2);
  const again = await call(COORDINATOR, 'PATCH', `/${PLAN}/decision`, { decision: 'REJECTED', responseNote: 'x' });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already been decided/);
  assert.equal((await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE })).status, 409);
});

test('#114 the student sees their plan only once it is accepted', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft({ status: 'SUBMITTED', entries: STORED_COMPLETE, submittedAt: new Date(),
    reviews: [{ decision: 'REJECTED', note: 'Fix it', decidedAt: new Date() }] }));
  const waiting = await call(STUDENT, 'GET', '/me');
  assert.equal(waiting.status, 404);
  assert.match(waiting.body.error, /accepted graduation plan/);

  state.plans[0].status = 'ACCEPTED';
  state.plans[0].reviews.push({ decision: 'ACCEPTED', note: 'Good luck', decidedAt: new Date() });
  // A course passed after acceptance stays in the accepted plan
  state.records.push({ course: id(101), status: 'completed', grade: 'A' });
  const { status, body } = await call(STUDENT, 'GET', '/me');
  assert.equal(status, 200);
  assert.equal(body.status, 'ACCEPTED');
  assert.deepEqual(body.terms.map((term) => [term.name, term.courses, term.plannedHours]),
    [['Spring 2027', ['CSEN 2'], 4], ['Summer Round 1 2027', [], 0], ['Summer Round 2 2027', [], 0], ['Winter 2027', ['CSEN 1', 'CSEN 4', 'CSEN 6'], 12]]);
  assert.equal(body.problems, null);
  assert.deepEqual(body.reviews.map((review) => review.note), ['Good luck']);
  assert.equal((await call(ADVISOR, 'GET', '/me')).status, 403);
});

test('#14 #106 a reassigned student\'s draft moves to the new advisor; a rejected plan returns to the current advisor', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft({ entries: STORED_COMPLETE }));
  // The Coordinator reassigns the student
  state.users[STUDENT].assignedAdvisor = OTHER_ADVISOR;
  assert.equal((await call(ADVISOR, 'GET', `/${PLAN}`)).status, 404);
  assert.equal((await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE })).status, 404);
  const options = await call(OTHER_ADVISOR, 'GET', `/options/${STUDENT}`);
  assert.deepEqual(options.body.existingPlan, { id: PLAN, status: 'DRAFT', createdByMe: true });
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/${PLAN}`)).status, 200);
  assert.equal((await call(OTHER_ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE })).status, 200);
  assert.equal(state.plans[0].advisor, OTHER_ADVISOR);

  // Submitted by the new advisor, then reassigned back: it stays with the advisor who submitted it (#110)
  assert.equal((await call(OTHER_ADVISOR, 'POST', `/${PLAN}/submit`)).status, 200);
  state.users[STUDENT].assignedAdvisor = ADVISOR;
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/${PLAN}`)).status, 200);
  assert.equal((await call(ADVISOR, 'GET', `/${PLAN}`)).status, 404);
  assert.deepEqual((await call(ADVISOR, 'GET', `/options/${STUDENT}`)).body.existingPlan, { id: null, status: 'SUBMITTED', createdByMe: false });
  // Rejected: back as a draft with the student's current advisor
  assert.equal((await call(COORDINATOR, 'PATCH', `/${PLAN}/decision`, { decision: 'REJECTED', responseNote: 'Fix it' })).status, 200);
  assert.equal((await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE })).status, 200);
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/${PLAN}`)).status, 404);
  // An unassigned student's draft waits for the next advisor
  state.users[STUDENT].assignedAdvisor = undefined;
  assert.equal((await call(ADVISOR, 'GET', `/${PLAN}`)).status, 404);
});

test('#113 after a plan is accepted the advisor can make a new one; only one plan is open at a time', async (t) => {
  const { state, call } = setup(t);
  const decidedAt = new Date('2026-11-20T10:00:00Z');
  state.plans.push(draft({ status: 'ACCEPTED', entries: STORED_COMPLETE, submittedAt: new Date(),
    reviews: [{ decision: 'ACCEPTED', note: 'ok', decidedAt }] }));
  const options = await call(ADVISOR, 'GET', `/options/${STUDENT}`);
  assert.equal(options.body.existingPlan, null);
  assert.deepEqual(options.body.acceptedPlan, { id: PLAN, acceptedAt: decidedAt.toISOString() });
  assert.equal((await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[1, 'Winter 2026']]) })).status, 201);

  state.plans.push(draft({ _id: id(7), status: 'SUBMITTED' }));
  const second = await call(ADVISOR, 'POST', '/', { studentId: STUDENT });
  assert.equal(second.status, 409);
  assert.equal(second.body.error, 'This student already has a graduation plan in progress');
});

test('#60 the advisor plans the bachelor project in a Winter or Spring term of the plan', async (t) => {
  const { state, call } = setup(t);
  const created = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[1, 'Winter 2026'], [4, 'Winter 2026']]),
    bachelorTerm: 'Winter 2026' });
  assert.equal(created.status, 201);
  assert.equal(state.created[0].bachelorTerm, 'Winter 2026');
  assert.equal(created.body.bachelorTerm, 'Winter 2026');
  assert.deepEqual(created.body.terms[0], { ...created.body.terms[0], bachelorProject: true, plannedHours: 8, extraHoursNeeded: 8 });
  const summer = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, bachelorTerm: 'Summer Round 1 2027' });
  assert.equal(summer.status, 400);
  assert.equal(summer.body.problems[0].code, 'BACHELOR_TERM');

  // Updating without bachelorTerm keeps it; null removes it
  state.plans.push(draft({ bachelorTerm: 'Winter 2027' }));
  assert.equal((await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE.slice(0, 1) })).status, 200);
  assert.equal(state.plans[0].bachelorTerm, 'Winter 2027');
  const removed = await call(ADVISOR, 'PUT', `/${PLAN}`, { entries: COMPLETE, bachelorTerm: null });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.bachelorTerm, null);
  assert.equal(removed.body.terms.some((term) => term.bachelorProject), false);
});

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
  evaluatePlan, placementSeasons, planningTerms, planRequirements, standardCreditLimit, termCreditLimits,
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

test('plan terms are the next Spring, Summer and Winter after the active term, in calendar order', () => {
  const names = (active) => planningTerms(active)?.map((term) => term.name);
  assert.deepEqual(names('Winter 2026'), ['Spring 2027', 'Summer 2027', 'Winter 2027']);
  assert.deepEqual(names('Spring 2027'), ['Summer 2027', 'Winter 2027', 'Spring 2028']);
  assert.deepEqual(names('Spring Makeup 2027'), ['Summer 2027', 'Winter 2027', 'Spring 2028']);
  assert.deepEqual(names('Summer Round 1 2027'), ['Winter 2027', 'Spring 2028', 'Summer 2028']);
  assert.deepEqual(names('Summer Makeup 2027'), ['Winter 2027', 'Spring 2028', 'Summer 2028']);
  assert.equal(planningTerms('Autumn 2026'), null);
});

test('#59 standard credit-hour allowances, with 25% fewer hours rounded up on probation', () => {
  assert.deepEqual([3, 4, 5, 6, 7, 8, 10, 13].map((semester) => standardCreditLimit(semester, 'Good Standing')), [34, 34, 30, 30, 28, 24, 24, 24]);
  assert.deepEqual([3, 5, 7, 8].map((semester) => standardCreditLimit(semester, 'Probation')), [26, 23, 21, 18]);
  // Winter and Spring each move the student one semester on; Summer keeps the semester before it
  assert.deepEqual(termCreditLimits(planningTerms('Winter 2026'), { currentSemester: 6, academicStanding: 'Good Standing' })
    .map(({ name, semester, creditLimit }) => [name, semester, creditLimit]),
  [['Spring 2027', 7, 28], ['Summer 2027', 7, 28], ['Winter 2027', 8, 24]]);
});

test('a course can be placed in the seasons of its published offerings and its curriculum season', () => {
  assert.deepEqual(placementSeasons(course(1, 9), MAJOR), ['Winter']);
  assert.deepEqual(placementSeasons(course(1, 10), MAJOR), ['Spring']);
  assert.deepEqual(placementSeasons(course(1, 9), MAJOR, ['Summer Round 2 2025', 'Spring Makeup 2025', 'Spring 2024']), ['Winter', 'Spring', 'Summer']);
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
  const terms = termCreditLimits(planningTerms('Spring 2027'), { currentSemester: 8, academicStanding: 'Good Standing' });
  return {
    terms, courses,
    requirements: planRequirements({ student: { major: MAJOR }, courses, records, electivesToRegister: 1 }),
    catalogue: new Map(courses.map((row) => [row._id, row])),
    seasonsByCourse: new Map(courses.map((row) => [row._id, placementSeasons(row, MAJOR, row === basics ? ['Summer Round 1 2025'] : [])])),
  };
}
const place = (pairs) => pairs.map(([n, term]) => ({ course: id(100 + n), term }));
const codes = (evaluation) => evaluation.problems.map((row) => row.code);

test('#103 a complete plan respects seasons, prerequisite order, corequisites and credit limits', () => {
  const fixture = evaluationFixture();
  // Terms: Summer 2027, Winter 2027, Spring 2028
  const evaluation = evaluatePlan({ ...fixture, entries: place([[1, 'Summer 2027'], [2, 'Winter 2027'], [5, 'Winter 2027'], [6, 'Winter 2027'], [3, 'Spring 2028']]) });
  assert.deepEqual(evaluation.problems, []);
  assert.deepEqual(evaluation.missing, []);
  assert.equal(evaluation.complete, true);
  assert.deepEqual(evaluation.terms.map((term) => [term.name, term.plannedHours, term.creditLimit]),
    [['Summer 2027', 4, 24], ['Winter 2027', 12, 24], ['Spring 2028', 4, 24]]);
});

test('#103 placements in the wrong season, before a prerequisite or over the limit are problems', () => {
  const fixture = evaluationFixture();
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: place([[2, 'Spring 2028']]) })), ['SEASON', 'PREREQUISITE']);
  // Same term as its prerequisite is not "after" it
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: place([[1, 'Winter 2027'], [2, 'Winter 2027']]) })), ['PREREQUISITE']);
  // A corequisite may be in the same term, not later
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: place([[1, 'Summer 2027'], [2, 'Winter 2027'], [3, 'Spring 2028']]) })), []);
  const lateCorequisite = { ...fixture, catalogue: new Map(fixture.catalogue), requirements: { ...fixture.requirements,
    required: fixture.requirements.required.map((row) => row.code === 'CSEN 3' ? { ...row, recommendedSemesters: [{ major: MAJOR, semester: 9 }] } : row) } };
  lateCorequisite.seasonsByCourse = new Map(fixture.seasonsByCourse).set(id(103), ['Winter', 'Spring']);
  lateCorequisite.seasonsByCourse.set(id(102), ['Winter', 'Spring']);
  assert.deepEqual(codes(evaluatePlan({ ...lateCorequisite, entries: place([[1, 'Summer 2027'], [3, 'Winter 2027'], [2, 'Spring 2028']]) })), ['COREQUISITE']);
  const tight = { ...fixture, terms: fixture.terms.map((term) => ({ ...term, creditLimit: 8 })) };
  assert.deepEqual(codes(evaluatePlan({ ...tight, entries: place([[1, 'Summer 2027'], [2, 'Winter 2027'], [5, 'Winter 2027'], [6, 'Winter 2027']]) })), ['CREDIT_LIMIT']);
});

test('#103 unknown terms, duplicates, courses that are not remaining and extra electives are problems', () => {
  const fixture = evaluationFixture();
  const second = course(7, 9, { courseType: 'ELECTIVE' });
  fixture.requirements.electiveOptions.push(second);
  fixture.seasonsByCourse.set(second._id, ['Winter']);
  assert.deepEqual(codes(evaluatePlan({ ...fixture, entries: [
    ...place([[1, 'Winter 2026'], [1, 'Summer 2027'], [1, 'Summer 2027'], [4, 'Winter 2027'], [6, 'Winter 2027'], [7, 'Winter 2027']]),
    { course: id(999), term: 'Winter 2027' }] })), ['UNKNOWN_TERM', 'DUPLICATE', 'NOT_REMAINING', 'NOT_REMAINING', 'TOO_MANY_ELECTIVES']);
});

test('#106 an unfinished plan lists what is missing; an approved exit exam replaces its course', () => {
  const fixture = evaluationFixture();
  const partial = evaluatePlan({ ...fixture, entries: place([[1, 'Summer 2027']]) });
  assert.deepEqual(partial.problems, []);
  assert.deepEqual(partial.missing.map((row) => row.code), ['CSEN 2', 'CSEN 3', 'CSEN 5']);
  assert.deepEqual(partial.electives, { required: 1, planned: 0 });
  assert.equal(partial.complete, false);
  const withExam = evaluatePlan({ ...fixture, exitExamCourseId: id(105),
    entries: place([[1, 'Summer 2027'], [2, 'Winter 2027'], [6, 'Winter 2027'], [3, 'Spring 2028']]) });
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
  // one elective slot (CSEN 6). Active term Winter 2026: the plan's terms are Spring 2027, Summer 2027, Winter 2027.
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
    plans: [], created: [], updates: [], deleted: [],
  };
  for (const user of Object.values(state.users)) Object.assign(user, { isActive: true, tokenVersion: 0 });

  t.mock.method(User, 'findById', (userId) => query(state.users[String(userId)] ?? null));
  t.mock.method(AcademicTerm, 'findOne', () => query({ name: 'Winter 2026' }));
  t.mock.method(Course, 'find', (filter) => {
    assert.deepEqual(filter, { majors: MAJOR });
    return query(state.courses);
  });
  t.mock.method(AcademicRecord, 'find', () => query(state.records));
  t.mock.method(Major, 'findById', () => query({ requiredElectivesBySemester: [{ semester: 9, count: 1 }, { semester: 10, count: 0 }] }));
  t.mock.method(CourseOffering, 'find', (filter) => {
    assert.equal(filter.publicationStatus, 'published');
    return query([]);
  });
  t.mock.method(ExitExamRequest, 'findOne', () => query(null));
  const planById = (planId) => state.plans.find((plan) => plan._id === String(planId)) ?? null;
  t.mock.method(GraduationPlan, 'exists', async (filter) => state.plans.some((plan) => plan.student === String(filter.student)));
  t.mock.method(GraduationPlan, 'findOne', (filter) => query(state.plans.find((plan) => plan.student === String(filter.student)) ?? null));
  t.mock.method(GraduationPlan, 'findById', (planId) => query(planById(planId)));
  t.mock.method(GraduationPlan, 'create', async (doc) => {
    state.created.push(doc);
    return { _id: PLAN, ...doc, status: 'DRAFT' };
  });
  t.mock.method(GraduationPlan, 'findOneAndUpdate', (filter, update) => {
    state.updates.push({ filter, update });
    const plan = planById(filter._id);
    return query(plan && plan.status === filter.status ? { ...plan, ...update.$set } : null);
  });
  t.mock.method(GraduationPlan, 'deleteOne', async (filter) => {
    state.deleted.push(filter);
    return { deletedCount: planById(filter._id)?.status === filter.status ? 1 : 0 };
  });
  t.mock.method(GraduationPlan, 'find', (filter) => {
    state.listFilter = filter;
    return query([]);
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
const draft = (extra = {}) => ({ _id: PLAN, student: STUDENT, advisor: ADVISOR, status: 'DRAFT',
  terms: ['Spring 2027', 'Summer 2027', 'Winter 2027'], entries: [], ...extra });

test('#103 the assigned advisor sees what the plan must cover and where each course may go', async (t) => {
  const { call } = setup(t);
  const { status, body } = await call(ADVISOR, 'GET', `/options/${STUDENT}`);
  assert.equal(status, 200);
  assert.deepEqual(body.terms.map((term) => [term.name, term.semester, term.creditLimit]),
    [['Spring 2027', 10, 24], ['Summer 2027', 10, 24], ['Winter 2027', 11, 24]]);
  assert.deepEqual(body.requiredCourses.map((row) => [row.code, row.seasons, row.prerequisites]),
    [['CSEN 1', ['Winter'], []], ['CSEN 2', ['Spring'], ['CSEN 3']], ['CSEN 4', ['Winter'], []]]);
  assert.deepEqual(body.electiveOptions.map((row) => row.code), ['CSEN 6']);
  assert.equal(body.electiveSlots, 1);
  assert.equal(body.existingPlan, null);
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/options/${STUDENT}`)).status, 403);
  assert.equal((await call(COORDINATOR, 'GET', `/options/${STUDENT}`)).status, 403);
});

test('#103 #106 the assigned advisor creates a private draft, finished or not', async (t) => {
  const { state, call } = setup(t);
  const { status, body } = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[1, 'Winter 2027']]) });
  assert.equal(status, 201);
  assert.equal(body.status, 'DRAFT');
  assert.equal(body.complete, false);
  assert.deepEqual(body.missing.map((row) => row.code), ['CSEN 2', 'CSEN 4']);
  assert.deepEqual(state.created, [{ student: STUDENT, advisor: ADVISOR, terms: ['Spring 2027', 'Summer 2027', 'Winter 2027'],
    entries: [{ course: id(101), term: 'Winter 2027' }] }]);

  const full = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: COMPLETE });
  assert.equal(full.status, 201);
  assert.equal(full.body.complete, true);
  assert.deepEqual(full.body.terms.map((term) => term.plannedHours), [4, 0, 12]);
});

test('#103 a draft with an invalid placement is not saved', async (t) => {
  const { state, call } = setup(t);
  const { status, body } = await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[1, 'Spring 2027']]) });
  assert.equal(status, 400);
  assert.equal(body.problems[0].code, 'SEASON');
  assert.match(body.error, /CSEN 1 is not offered in Spring/);
  assert.equal((await call(ADVISOR, 'POST', '/', { studentId: STUDENT, entries: entries([[3, 'Winter 2027']]) })).body.problems[0].code, 'NOT_REMAINING');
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
  assert.deepEqual(state.updates[0].filter, { _id: PLAN, advisor: ADVISOR, status: 'DRAFT' });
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
  assert.deepEqual(state.deleted.at(-1), { _id: PLAN, advisor: ADVISOR, status: 'DRAFT' });
});

test('#106 a draft is visible only to the advisor who created it', async (t) => {
  const { state, call } = setup(t);
  state.plans.push(draft({ entries: [{ course: id(101), term: 'Winter 2027' }] }));
  const own = await call(ADVISOR, 'GET', `/${PLAN}`);
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.entries, [{ term: 'Winter 2027', course: { id: id(101), code: 'CSEN 1', name: 'Course 1', creditHours: 4 } }]);
  assert.equal((await call(OTHER_ADVISOR, 'GET', `/${PLAN}`)).status, 404);
  assert.equal((await call(COORDINATOR, 'GET', `/${PLAN}`)).status, 403);
  assert.equal((await call(STUDENT, 'GET', `/${PLAN}`)).status, 403);
  assert.equal((await call(ADVISOR, 'GET', '/drafts')).status, 200);
  assert.deepEqual(state.listFilter, { advisor: ADVISOR, status: 'DRAFT' });
});

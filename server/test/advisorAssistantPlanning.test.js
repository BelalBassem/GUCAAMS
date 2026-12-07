import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeStrength, rankElectives, tokens } from '../config/electiveRanking.js';
import { proposeGraduationPlan } from '../config/graduationPlanProposal.js';
import { planningTerms, planRequirements, termCreditLimits, usualCourseSeason } from '../config/graduationPlanning.js';

const major = 'm1';
const course = (code, semester, extra = {}) => ({ _id: code, code, name: `${code} course`, courseType: extra.type ?? 'CORE', majors: [major],
  recommendedSemesters: [{ major, semester }], lectureHours: 2, tutorialHours: 2, labHours: extra.lab ?? 2, prerequisites: extra.prerequisites ?? [], isArchived: false });

function contextFor(courses, { semester = 7, records = [], electiveSlots = 2, standing = 'Good Standing', summer = new Map() } = {}) {
  const student = { _id: 's1', major, currentSemester: semester, academicStanding: standing };
  return {
    terms: termCreditLimits(planningTerms('Winter 2026'), student, semester), academicStanding: standing,
    requirements: planRequirements({ student, courses, records, electivesToRegister: electiveSlots }),
    catalogue: new Map(courses.map((row) => [row._id, row])),
    usualSeasonsByCourse: new Map(courses.map((row) => [row._id, usualCourseSeason(row, major)])),
    confirmedSummerTermsByCourse: summer, exitExamCourseId: null,
  };
}

test('grades map onto a 0–1 strength where A+ is best and fails do not count', () => {
  assert.equal(gradeStrength('A+'), 1);
  assert.equal(gradeStrength('D'), 0);
  assert.equal(gradeStrength('F'), null);
  assert.ok(gradeStrength('B') > gradeStrength('C'));
});

test('electives rank by related grades and stated interests, with readable factors', () => {
  const records = [{ course: 'CSEN401', status: 'completed', grade: 'A' }, { course: 'CSEN601', status: 'completed', grade: 'D' }];
  const profiles = new Map([
    ['E1', { track: 'Artificial Intelligence', topics: ['machine learning', 'neural networks'], relatedCourses: ['CSEN401'] }],
    ['E2', { track: 'Networks', topics: ['routing', 'protocols'], relatedCourses: ['CSEN601'] }],
  ]);
  const ranked = rankElectives({ electives: [{ courseId: 'E2', code: 'E2', name: 'Networks' }, { courseId: 'E1', code: 'E1', name: 'AI' }],
    profiles, records, catalogue: new Map([['CSEN401', { code: 'CSEN401' }], ['CSEN601', { code: 'CSEN601' }]]), interests: 'He wants machine learning' });
  assert.deepEqual(ranked.map((row) => row.code), ['E1', 'E2']);
  assert.ok(ranked[0].factors.some((row) => row.factor === 'INTERESTS' && row.detail.includes('machine')));
  assert.ok(ranked[0].factors.some((row) => row.detail.includes('CSEN401 (A)')));
  assert.ok(!tokens('he wants the').length);
});

test('the proposal respects seasons and prerequisites and fills elective slots by ranking', () => {
  const c1 = course('C1', 7); const c2 = course('C2', 8, { prerequisites: ['C1'] }); const c3 = course('C3', 7);
  const electives = ['E1', 'E2', 'E3'].map((code) => course(code, 9, { type: 'ELECTIVE', lab: 0 }));
  const context = contextFor([c1, c2, c3, ...electives]);
  const plan = proposeGraduationPlan({ context, electiveRanking: ['E3', 'E1', 'E2'] });
  const termOf = (id) => plan.entries.find((entry) => entry.courseId === id)?.term;
  assert.equal(termOf('C1'), 'Winter 2026');
  assert.equal(termOf('C2'), 'Spring 2027');
  assert.deepEqual(plan.electives.map((row) => row.code), ['E3', 'E1']);
  assert.equal(termOf('E2'), undefined);
  assert.equal(plan.problems.length, 0);
  assert.equal(plan.complete, true);
});

test('overflow uses extra hours first and unconfirmed Summer rounds last, and says so', () => {
  const winter = Array.from({ length: 7 }, (_, index) => course(`W${index}`, 7));
  const plan = proposeGraduationPlan({ context: contextFor(winter, { electiveSlots: 0 }) });
  const winterTerm = plan.terms.find((term) => term.name === 'Winter 2026');
  assert.equal(winterTerm.plannedHours, 30);
  assert.equal(winterTerm.extraHoursNeeded, 2);
  assert.ok(plan.unconfirmedSummer.length >= 1);
  assert.equal(plan.problems.length, 0);
});

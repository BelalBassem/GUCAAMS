import assert from 'node:assert/strict';
import test from 'node:test';
import { remainingCurriculumCourses, projectTranscript } from '../config/academicHistory.js';
import { daysOff, placeWithDaysOff, validateSharedDaysOff, dayOffSummary } from '../config/generatedDaysOff.js';
import { emptyDays, flattenTemplate, validateTimetables } from '../config/generatedTimetable.js';

test('remaining courses include every unfinished course through the current semester, independent of standing', () => {
  const student = { major: 'major', currentSemester: 7, advisingReasons: ['SPRING_INTAKE'] };
  const course = (id, semester, isArchived = false) => ({ _id: id, majors: ['major'], recommendedSemesters: [{ major: 'major', semester }], isArchived });
  const courses = [course('failed', 1), course('unattended', 2), course('neverRegistered', 6), course('currentMissing', 7),
    course('future', 8), course('passed', 3), course('enrolled', 4), course('archived', 2, true)];
  assert.deepEqual(remainingCurriculumCourses(courses, student, new Set(['passed']), new Set(['enrolled'])).map((row) => row._id),
    ['failed', 'unattended', 'neverRegistered', 'currentMissing']);
});

test('transcript projects original and makeup grades into their assessment periods without changing effective grades', () => {
  const course = { code: 'AS102', name: 'English', lectureHours: 2, tutorialHours: 0, labHours: 0 };
  const record = { _id: 'record', course, term: { name: 'Winter 2025' }, grade: 'B', assessmentHistory: [
    { attemptNumber: 0, term: { name: 'Winter 2025' }, grade: 'F' },
    { attemptNumber: 1, term: { name: 'Spring Makeup 2026' }, grade: 'FF' },
    { attemptNumber: 2, term: { name: 'Summer Makeup 2026' }, grade: 'B' },
  ] };
  const { years, selectedYearResults } = projectTranscript([record], '2025/2026');
  assert.equal(years[0].id, '2025/2026');
  assert.equal(selectedYearResults.winter[0].grade, 'F');
  assert.equal(selectedYearResults.springMakeup[0].grade, 'FF');
  assert.equal(selectedYearResults.summerMakeup[0].grade, 'B');
  assert.equal(new Set(Object.values(selectedYearResults).flat().map((row) => String(row.id))).size, 3);
  assert.equal(record.grade, 'B');
  const makeupOnly = projectTranscript([{ ...record, term: { name: 'Winter 2024' }, assessmentHistory: [record.assessmentHistory[2]] }], '2025/2026');
  assert.equal(makeupOnly.years[0].id, '2025/2026');
});

function schedulingFixture({ lectureHours = 4, tutorialHours = 4, labHours = 4 } = {}) {
  const cohort = { academicTerm: 'term', major: 'major', semesterNumber: 7 };
  const instructors = ['Lecturer', 'TA Tutorial', 'TA Lab'].map((instructorType) => ({ instructorType, name: instructorType, email: `${instructorType.replaceAll(' ', '')}@guc.edu.eg` }));
  const offering = { _id: 'offering', term: 'term', publicationStatus: 'published', instructors,
    course: { code: 'CSEN701', majors: ['major'], recommendedSemesters: [{ major: 'major', semester: 7 }], lectureHours, tutorialHours, labHours } };
  const rooms = ['LECTURE', 'TUTORIAL', 'LAB'].map((roomType) => ({ _id: roomType, roomType }));
  const template = (groupNumber, tutorialNumber) => ({ ...cohort, groupNumber, ...(tutorialNumber ? { tutorialNumber } : {}), plannedStudentCount: 8, ...emptyDays() });
  return { offering, rooms, template };
}

test('independent generation keeps lectures fixed and gives sibling tutorials identical off days and cohort counts', () => {
  const { offering, rooms, template } = schedulingFixture();
  const lectures = [template(1), template(2)];
  placeWithDaysOff('LECTURE', lectures, [offering], rooms, [], { maxMilliseconds: 1200 });
  assert.ok(lectures.flatMap(flattenTemplate).every((row) => row.componentType === 'LECTURE'));
  const saved = JSON.stringify(lectures);
  const tutorials = [template(1, 1), template(1, 2), template(2, 1), template(2, 2)];
  placeWithDaysOff('TUTORIAL', tutorials, [offering], rooms, lectures, { maxMilliseconds: 1200 });
  assert.equal(JSON.stringify(lectures), saved);
  validateTimetables([...lectures, ...tutorials], [offering], rooms);
  validateSharedDaysOff(lectures, tutorials);
  const counts = lectures.map((lecture) => {
    const children = tutorials.filter((row) => row.groupNumber === lecture.groupNumber);
    assert.deepEqual(daysOff([lecture, children[0]]), daysOff([lecture, children[1]]));
    return daysOff([lecture, children[0]]).length;
  });
  assert.ok(counts[0] >= 2); assert.equal(counts[0], counts[1]);
});

test('aggregate load falls back to one or zero days off with valid independent schedules and warnings', () => {
  for (const [hours, expected] of [[16, 1], [20, 0]]) {
    const { offering, rooms, template } = schedulingFixture({ lectureHours: 12, tutorialHours: hours, labHours: hours });
    const lectures = [template(1)]; const tutorials = [template(1, 1)];
    placeWithDaysOff('LECTURE', lectures, [offering], rooms, []);
    assert.equal(lectures[0].generationPolicy.targetDaysOff, expected);
    placeWithDaysOff('TUTORIAL', tutorials, [offering], rooms, lectures);
    validateTimetables([...lectures, ...tutorials], [offering], rooms);
    const summary = dayOffSummary(lectures, tutorials);
    assert.equal(summary.achievedDaysOff, expected); assert.ok(summary.warnings.length);
  }
});

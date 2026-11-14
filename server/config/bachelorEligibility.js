import { curriculumSemester } from './advisingEligibility.js';
import { isElective } from './electiveProgress.js';
import { idOf } from './generatedTimetable.js';
import { FAILURE_GRADES, PASSING_GRADES, normalizeGermanGrade } from './studentGpa.js';

// The English sequence in the curriculum, including RPW.
const englishCodes = ['AS102', 'SM101', 'CPS402', 'RPW401'];
const courseCode = (course) => course.code.replace(/\s+/g, '').toUpperCase();

export function bachelorEligibility(courses, records, major) {
  const curriculum = courses.filter((course) => !course.isArchived);
  const required = curriculum.filter((course) => {
    const semester = curriculumSemester(course, major);
    return Number.isInteger(semester) && semester >= 1 && semester <= 6 && !isElective(course)
      && !englishCodes.includes(courseCode(course));
  });
  const passed = new Set();
  const failed = new Set();
  const attendanceFailures = new Set();
  for (const record of records) {
    if (record.status !== 'completed') continue;
    const grade = normalizeGermanGrade(record.grade);
    if (PASSING_GRADES.includes(grade)) passed.add(idOf(record.course));
    if (grade === 'ABS') attendanceFailures.add(idOf(record.course));
    else if (FAILURE_GRADES.includes(grade)) failed.add(idOf(record.course));
  }

  const missing = englishCodes.filter((code) => !curriculum.some((course) =>
    courseCode(course) === code && passed.has(idOf(course)))).map((code) => `Pass ${code}.`);
  if (!required.length) missing.push('Semester 1–6 curriculum is unavailable.');

  const outstandingFailures = [];
  for (const course of required) {
    const id = idOf(course);
    if (passed.has(id)) continue;
    if (attendanceFailures.has(id)) missing.push(`Pass ${course.code} to clear the attendance failure.`);
    else if (failed.has(id)) outstandingFailures.push(course.code);
    else missing.push(`Complete ${course.code}.`);
  }
  if (outstandingFailures.length > 2) {
    missing.push(`At most two failed semester 1–6 courses may remain. Outstanding failures: ${outstandingFailures.sort().join(', ')}.`);
  }
  return { eligible: missing.length === 0, missing };
}

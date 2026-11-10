import { PASSING_GRADES, FAILURE_GRADES, normalizeGermanGrade } from './studentGpa.js';
import { isElective } from './electiveProgress.js';

const idOf = (value) => String(value?._id ?? value);
const isPassed = (record) => record.status === 'completed' && PASSING_GRADES.includes(normalizeGermanGrade(record.grade));
const isFailed = (record) => FAILURE_GRADES.includes(normalizeGermanGrade(record.grade));
const isUngradedRegistration = (record) => record.status === 'in-progress' && !normalizeGermanGrade(record.grade);

// #108 - Courses of the student's curriculum that were failed and not passed since. Electives are excluded
// because elective credit is pooled: a failed elective is replaced by any other elective, not repeated.
// Archived courses are no longer part of the curriculum.
export function remainingFailedCourses(courses, records) {
  const recordsByCourse = new Map();
  for (const record of records) {
    const key = idOf(record.course);
    if (!recordsByCourse.has(key)) recordsByCourse.set(key, []);
    recordsByCourse.get(key).push(record);
  }
  return courses.filter((course) => !course.isArchived && !isElective(course)).flatMap((course) => {
    const courseRecords = recordsByCourse.get(idOf(course)) ?? [];
    if (courseRecords.some(isPassed)) return [];
    const failedAttempts = courseRecords.filter(isFailed).length;
    if (!failedAttempts) return [];
    return [{ id: idOf(course), code: course.code, name: course.name, failedAttempts,
      isBeingRepeated: courseRecords.some(isUngradedRegistration) }];
  }).sort((a, b) => String(a.code).localeCompare(String(b.code)));
}

// Why an exit exam cannot be requested, or null when it can. With courseId, also checks that it is that course.
export function exitExamBlocker(failedCourses, courseId) {
  if (!failedCourses.length) return 'The student has no remaining failed course';
  if (failedCourses.length > 1) {
    return `An exit exam needs exactly one remaining failed course; the student has ${failedCourses.length}`;
  }
  const [course] = failedCourses;
  if (courseId && course.id !== String(courseId)) return `${course.code} is the student's only remaining failed course`;
  if (course.isBeingRepeated) return `${course.code} is being repeated in the current term`;
  return null;
}

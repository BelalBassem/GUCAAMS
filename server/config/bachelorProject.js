import { creditHours } from './graduationPlanning.js';

export const BACHELOR_COURSE_LIMIT = 4;
export const BACHELOR_HOUR_LIMIT = 24;

const humanitiesCodes = new Set(['DE101', 'DE202', 'DE303', 'DE404', 'MNGT601', 'HUMA1001']);

export function bachelorCourseCategory(course) {
  const code = course.code.replace(/\s+/g, '').toUpperCase();
  const name = course.name?.trim().toLowerCase();
  if (humanitiesCodes.has(code) || name === 'seminar') return 'HUMA';
  return course.courseType?.trim().toUpperCase() === 'CORE' ? 'CORE' : null;
}

export function bachelorCourseIssue(courses) {
  if (courses.length > BACHELOR_COURSE_LIMIT) return 'Choose at most four courses with the bachelor project.';
  const categories = courses.map(bachelorCourseCategory);
  if (categories.includes(null)) return 'Choose core courses or the specified bachelor-project humanities.';
  if (categories.filter((category) => category === 'CORE').length > 2
    || categories.filter((category) => category === 'HUMA').length > 2) {
    return 'Choose at most two core courses and two humanities with the bachelor project.';
  }
  if (courses.reduce((total, course) => total + creditHours(course), 0) > BACHELOR_HOUR_LIMIT) {
    return 'Courses accompanying the bachelor project cannot exceed 24 credit hours.';
  }
  return null;
}

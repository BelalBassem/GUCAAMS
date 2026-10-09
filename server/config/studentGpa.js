// The supplied German scale, in tenths for exact comparisons with 3.7.
export const GERMAN_GRADE_TENTHS = Object.freeze({
  'A+': 7, A: 10, 'A-': 13,
  'B+': 17, B: 20, 'B-': 23,
  'C+': 27, C: 30, 'C-': 33,
  'D+': 37, D: 40, F: 50, FF: 50, FA: 50, FX: 50, FC: 50, ABS: 50,
});
export const PASSING_GRADES = Object.freeze(Object.keys(GERMAN_GRADE_TENTHS).filter((grade) => GERMAN_GRADE_TENTHS[grade] < 50));
export const FAILURE_GRADES = Object.freeze(['F', 'FF', 'FA', 'FX', 'FC', 'ABS']);
export const MAKEUP_GRADES = Object.freeze(['F', 'FF', 'FA', 'FX']);

export const ACADEMIC_STANDINGS = Object.freeze({
  GOOD_STANDING: 'Good Standing',
  PROBATION: 'Probation',
});

export function academicStandingForGpa(gpa) {
  if (gpa == null) return ACADEMIC_STANDINGS.GOOD_STANDING;
  if (!Number.isFinite(gpa) || gpa < 0.7 || gpa > 5) {
    throw Object.assign(new Error('GPA must be a number on the German scale or null'), { status: 409 });
  }
  return gpa >= 3.7 ? ACADEMIC_STANDINGS.PROBATION : ACADEMIC_STANDINGS.GOOD_STANDING;
}

// Both display labels and UI codes identify the same stored value.
export function normalizeAcademicStanding(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase().replace(/\s+/g, '_');
  return Object.hasOwn(ACADEMIC_STANDINGS, code) ? ACADEMIC_STANDINGS[code] : null;
}

export const normalizeGermanGrade = (grade) =>
  typeof grade === 'string' ? grade.trim().toUpperCase() : '';

// Every completed, graded attempt counts, including archived courses and F.
// Missing/unknown grades do not have a numeric value on this scale.
export function calculateStudentGpa(records) {
  let hours = 0;
  let weightedTenths = 0;
  for (const record of records) {
    const grade = normalizeGermanGrade(record.grade);
    if (record.status !== 'completed' || !Object.hasOwn(GERMAN_GRADE_TENTHS, grade)) continue;
    const course = record.course;
    const components = [course?.lectureHours, course?.tutorialHours, course?.labHours];
    const weight = components.reduce((sum, value) => sum + value, 0);
    if (components.some((value) => !Number.isInteger(value) || value < 0) || weight <= 0) {
      throw Object.assign(new Error('A completed graded record references a missing course or invalid course hours'), { status: 409 });
    }
    hours += weight;
    weightedTenths += GERMAN_GRADE_TENTHS[grade] * weight;
  }
  return {
    gpa: hours ? weightedTenths / (10 * hours) : null,
    isProbation: hours > 0 && weightedTenths >= 37 * hours,
  };
}

export function studentGpaChanges(student, { gpa, isProbation }) {
  const changes = {};
  if (student.gpa !== gpa) changes.gpa = gpa;
  const academicStanding = academicStandingForGpa(gpa);
  if (student.academicStanding !== academicStanding) changes.academicStanding = academicStanding;
  if (student.role === 'normal_student' && isProbation) {
    changes.role = 'advising_student';
    changes.advisingReasons = ['PROBATION'];
  }
  return changes;
}

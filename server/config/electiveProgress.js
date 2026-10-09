import { PASSING_GRADES, normalizeGermanGrade } from './studentGpa.js';
import { expectedTermName } from './studentCurriculum.js';

const idOf = (value) => String(value?._id ?? value);
export const isElective = (course) => String(course?.courseType ?? '').trim().toUpperCase() === 'ELECTIVE';
export function electiveRequirements(major) {
  const entries = major?.requiredElectivesBySemester;
  if (!Array.isArray(entries) || entries.some((row) => !Number.isInteger(row.semester) || row.semester < 1
    || row.semester > 10 || !Number.isInteger(row.count) || row.count < 0)
    || new Set(entries.map((row) => row.semester)).size !== entries.length) return null;
  return [...entries].sort((a, b) => a.semester - b.semester).map(({ semester, count }) => ({ semester, count }));
}
export function electiveTermCount(major, semester) {
  if (semester < 9) return 0;
  return electiveRequirements(major)?.find((row) => row.semester === (semester % 2 ? 9 : 10))?.count ?? 0;
}

// Requirement credit is pooled. Attempts affect GPA independently of earned credit.
export function calculateElectiveProgress({ student, major, courses, records, terms = [], asOf = new Date() }) {
  const requirements = electiveRequirements(major);
  const eligible = new Set(courses.filter((course) => isElective(course)
    && course.majors?.some((id) => idOf(id) === idOf(student.major))).map(idOf));
  const passed = new Set(records.filter((row) => eligible.has(idOf(row.course)) && row.status === 'completed'
    && PASSING_GRADES.includes(normalizeGermanGrade(row.grade))).map((row) => idOf(row.course)));
  const active = new Set(records.filter((row) => eligible.has(idOf(row.course)) && row.status === 'in-progress'
    && !passed.has(idOf(row.course))).map((row) => idOf(row.course)));
  const configurationIssues = [];
  if (!requirements && student.currentSemester >= 9) configurationIssues.push('Elective requirements are not configured for the student major');
  const requiredTotal = requirements?.reduce((sum, row) => sum + row.count, 0) ?? null;
  const requiredByCurrentSemester = requirements?.filter((row) => row.semester <= student.currentSemester)
    .reduce((sum, row) => sum + row.count, 0) ?? null;
  const unfilledSlots = [];
  let credit = passed.size;
  for (const row of requirements ?? []) {
    for (let number = 1; number <= row.count; number++) {
      if (credit > 0) { credit--; continue; }
      if (row.semester > student.currentSemester) continue;
      const originName = expectedTermName(student, row.semester);
      const origin = terms.find((term) => term.name === originName);
      const slot = { source: 'ELECTIVE_REQUIREMENT', requirementSemester: row.semester, electiveSlot: number,
        originTerm: originName, originTermId: origin ? idOf(origin) : null, deadline: null, overdue: false };
      if (!origin) configurationIssues.push(`Missing curriculum term ${originName} for semester ${row.semester} electives`);
      else {
        const finals = terms.filter((term) => term.makeupAttemptNumber === 2
          && term.makeupForTerms?.some((id) => idOf(id) === idOf(origin)));
        if (finals.length !== 1) configurationIssues.push(`Expected one second-makeup term for ${origin.name}`);
        else { slot.deadline = new Date(finals[0].termEnd).toISOString(); slot.overdue = asOf > new Date(slot.deadline); }
      }
      unfilledSlots.push(slot);
    }
  }
  return { configured: requirements !== null, requirements, requiredTotal, requiredByCurrentSemester,
    currentSemesterTarget: Math.min(electiveTermCount(major, student.currentSemester), student.currentSemester > 10 ? 2 : Infinity),
    passedCount: passed.size, passedCourseIds: [...passed].sort(), activeRegistrationCount: active.size,
    activeCourseIds: [...active].sort(), remainingCount: requiredTotal === null ? null : Math.max(0, requiredTotal - passed.size),
    remainingToRegister: requiredTotal === null ? null : Math.max(0, requiredTotal - passed.size - active.size),
    overdueCount: unfilledSlots.filter((row) => row.overdue).length, unfilledSlots,
    configurationIssues: [...new Set(configurationIssues)].sort() };
}

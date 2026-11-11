import { PASSING_GRADES, FAILURE_GRADES, normalizeGermanGrade } from './studentGpa.js';
import { isElective } from './electiveProgress.js';

// Mandatory-course candidates (#61)
const MANDATORY_PASSING_GRADES = new Set(PASSING_GRADES);
const MANDATORY_FAILURE_GRADES = new Set(FAILURE_GRADES);
const idOf = (value) => String(value?._id ?? value);
const invalidMandatoryHistory = (course, detail) => {
  throw Object.assign(new Error(`Academic history for ${course.code} ${detail}`), { status: 409 });
};
export const isEmptyGrade = (grade) => grade == null || (typeof grade === 'string' && !grade.trim());
const isUnattendedPlaceholder = (record) => record.status === 'unattended'
  && isEmptyGrade(record.grade) && isEmptyGrade(record.courseworkGrade)
  && !record.assessmentHistory?.length && !record.gradeCorrections?.length;

function mandatoryAttemptOrder(record, course) {
  const period = (term) => {
    const start = term?.termStart == null ? NaN : new Date(term.termStart).getTime();
    const end = term?.termEnd == null ? NaN : new Date(term.termEnd).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) invalidMandatoryHistory(course, 'has a missing or invalid assessment term.');
    return [end, start];
  };
  const enrollment = period(record.term);
  const assessments = (record.assessmentHistory ?? []).map((assessment) => {
    if (![0, 1, 2].includes(assessment.attemptNumber)) invalidMandatoryHistory(course, 'has an invalid assessment attempt number.');
    return { order: [...period(assessment.term), assessment.attemptNumber] };
  }).sort((a, b) => compareAttemptOrder(b.order, a.order));
  const latest = assessments[0]?.order ?? [...enrollment, 0];
  // Calendar periods determine attempt order. Entry/correction timestamps do not.
  return [...latest.slice(0, 2), ...enrollment, latest[2], idOf(record)];
}
function compareAttemptOrder(a, b) {
  for (let index = 0; index < a.length; index++) {
    const difference = typeof a[index] === 'number' ? a[index] - b[index] : a[index].localeCompare(b[index]);
    if (difference) return difference;
  }
  return 0;
}
export function latestMandatoryAttempt(records, course) {
  const attempts = records.filter((record) => !isUnattendedPlaceholder(record))
    .map((record) => ({ record, order: mandatoryAttemptOrder(record, course) }));
  attempts.sort((a, b) => compareAttemptOrder(b.order, a.order));
  return attempts[0]?.record ?? null;
}
export function mandatoryOutcome(record, course) {
  if (!record) return { type: 'unattended' };
  const grade = normalizeGermanGrade(record.grade);
  if (MANDATORY_FAILURE_GRADES.has(grade)) return { type: 'failed', grade };
  if (record.status === 'completed' && MANDATORY_PASSING_GRADES.has(grade)) return { type: 'passed' };
  invalidMandatoryHistory(course, 'has an attempted course without a recognized final grade.');
}

export function mandatoryCurriculumSemester(course, major, semesterNumber) {
  const semester = course.recommendedSemesters?.find((entry) => idOf(entry.major) === idOf(major))?.semester;
  if (course.isArchived || isElective(course)) return null;
  return Number.isInteger(semester) && semester > 0 && semester <= semesterNumber - 2 ? semester : null;
}

// #63 and #64 use the TA-confirmed backlog rule. #61 still shows all failures.
export function isMandatoryBacklogCourse(course, priorCompletedAttempts) {
  if (priorCompletedAttempts.some((record) => MANDATORY_PASSING_GRADES.has(normalizeGermanGrade(record.grade)))) {
    return false;
  }
  const outcome = mandatoryOutcome(latestMandatoryAttempt(priorCompletedAttempts, course), course);
  return outcome.type === 'unattended' || outcome.grade === 'ABS';
}

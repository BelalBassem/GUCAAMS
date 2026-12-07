// Graduation-plan proposal for the AI Advisor Assistant. It places every remaining course in the
// earliest planning term the rules allow (season, prerequisites, credit limits), preferring terms
// that need no extra hours, then checks the result with the same evaluatePlan the plan editor uses.
import { creditHours, evaluatePlan, isSummerPlanSeason, withBachelorTerm } from './graduationPlanning.js';

const idOf = (value) => String(value?._id ?? value);
const semesterOf = (course) => Math.min(...(course.recommendedSemesters ?? []).map((row) => row.semester).filter(Number.isInteger), 99);

/**
 * @param context         the graduation-plan context (loadPlanningContext)
 * @param electiveRanking ordered elective course ids, best first (electives fill the plan's elective slots)
 */
export function proposeGraduationPlan({ context, electiveRanking = [], bachelorTerm = null }) {
  const terms = withBachelorTerm(context.terms, bachelorTerm, context.academicStanding);
  const { requirements } = context;
  const cleared = (courseId) => requirements.passed.has(courseId) || requirements.inProgress.has(courseId)
    || courseId === (context.exitExamCourseId && idOf(context.exitExamCourseId));
  const electiveIds = new Set(requirements.electiveOptions.map(idOf));
  const chosenElectives = electiveRanking.map(idOf).filter((courseId) => electiveIds.has(courseId)).slice(0, requirements.electiveSlots);
  for (const course of requirements.electiveOptions) {
    if (chosenElectives.length >= requirements.electiveSlots) break;
    if (!chosenElectives.includes(idOf(course))) chosenElectives.push(idOf(course));
  }
  const byId = new Map([...requirements.required, ...requirements.electiveOptions].map((course) => [idOf(course), course]));
  const pending = [...requirements.required.filter((course) => idOf(course) !== (context.exitExamCourseId && idOf(context.exitExamCourseId))),
    ...chosenElectives.map((courseId) => byId.get(courseId))]
    .sort((a, b) => semesterOf(a) - semesterOf(b) || a.code.localeCompare(b.code));
  const hours = terms.map(() => 0);
  const placedAt = new Map();

  const fits = (course, index, { allowExtra, allowUnconfirmedSummer }) => {
    const term = terms[index];
    const summer = isSummerPlanSeason(term.season);
    if (summer) {
      const confirmed = context.confirmedSummerTermsByCourse.get(idOf(course))?.has(term.name);
      if (!confirmed && !allowUnconfirmedSummer) return false;
    } else if (context.usualSeasonsByCourse.get(idOf(course)) !== term.season) return false;
    const limit = allowExtra ? term.creditLimit : Math.min(term.creditLimit, term.standardLimit);
    if (hours[index] + creditHours(course) > limit) return false;
    if ((course.prerequisites ?? []).map(idOf).some((prerequisite) => !cleared(prerequisite) && !(placedAt.get(prerequisite) < index))) return false;
    return !(course.corequisites ?? []).map(idOf).some((corequisite) => !cleared(corequisite) && !(placedAt.get(corequisite) <= index));
  };
  // Pass 1 keeps every term within its standard allowance; later passes accept extra hours, then unconfirmed Summer rounds.
  for (const mode of [{ allowExtra: false, allowUnconfirmedSummer: false }, { allowExtra: true, allowUnconfirmedSummer: false },
    { allowExtra: true, allowUnconfirmedSummer: true }]) {
    let progress = true;
    while (progress) {
      progress = false;
      for (const course of pending) {
        if (placedAt.has(idOf(course))) continue;
        const index = terms.findIndex((term, position) => fits(course, position, mode));
        if (index >= 0) { placedAt.set(idOf(course), index); hours[index] += creditHours(course); progress = true; }
      }
    }
  }
  const entries = [...placedAt].map(([courseId, index]) => ({ course: courseId, term: terms[index].name }));
  const evaluation = evaluatePlan({ ...context, terms, entries, bachelorTerm });
  const unplaced = pending.filter((course) => !placedAt.has(idOf(course))).map((course) => ({ id: idOf(course), code: course.code, name: course.name }));
  return {
    entries: entries.map((entry) => ({ courseId: entry.course, term: entry.term })),
    terms: evaluation.terms.map((term) => ({ name: term.name, season: term.season, semester: term.semester, plannedHours: term.plannedHours,
      standardLimit: term.standardLimit, creditLimit: term.creditLimit, extraHoursNeeded: term.extraHoursNeeded, courses: term.courses })),
    electives: chosenElectives.map((courseId) => ({ id: courseId, code: byId.get(courseId)?.code })),
    problems: evaluation.problems, missing: evaluation.missing, unplaced, complete: evaluation.complete,
    unconfirmedSummer: entries.filter((entry) => isSummerPlanSeason(terms.find((term) => term.name === entry.term)?.season)
      && !context.confirmedSummerTermsByCourse.get(idOf(entry.course))?.has(entry.term)).map((entry) => byId.get(idOf(entry.course))?.code),
  };
}

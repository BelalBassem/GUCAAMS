import { deriveTermDetails } from './termDetails.js';
import { recommendedSemester } from './studentStanding.js';
import { isElective } from './electiveProgress.js';
import { ACADEMIC_STANDINGS, PASSING_GRADES, normalizeGermanGrade } from './studentGpa.js';
import { BACHELOR_HOUR_LIMIT, bachelorCourseIssue } from './bachelorProject.js';

// #103 - A graduation plan places courses in the next Spring, Summer Round 1, Summer Round 2 and Winter terms after
// the active term (team clarification, 13 November 2026: Summer is two rounds). The terms are named by the plan; they
// need not exist yet.
export const PLAN_SEASONS = ['Winter', 'Spring', 'Summer Round 1', 'Summer Round 2'];
// Calendar order within a year: Spring (Feb), its makeup, Summer rounds, Summer makeup, Winter (Sep)
const CALENDAR_POSITION = { Spring: 1, 'Spring Makeup': 2, 'Summer Round 1': 3, 'Summer Round 2': 4, 'Summer Makeup': 5, Winter: 6 };
// Each Summer round allows 10 credit hours (team clarification, 13 November 2026)
export const SUMMER_ROUND_LIMIT = 10;
const isSummer = (season) => season.startsWith('Summer');

const idOf = (value) => String(value?._id ?? value);
export const creditHours = (course) => (course.lectureHours ?? 0) + (course.tutorialHours ?? 0) + (course.labHours ?? 0);

export function planningTerms(activeTermName) {
  const details = deriveTermDetails(activeTermName);
  if (!details) return null;
  const year = Number(activeTermName.slice(-4));
  const position = CALENDAR_POSITION[details.season];
  return PLAN_SEASONS.map((season) => ({ season, year: CALENDAR_POSITION[season] > position ? year : year + 1 }))
    .sort((a, b) => a.year - b.year || CALENDAR_POSITION[a.season] - CALENDAR_POSITION[b.season])
    .map(({ season, year: termYear }) => ({ name: `${season} ${termYear}`, season }));
}
export function seasonOfPlanTerm(name) {
  const season = deriveTermDetails(name)?.season;
  return PLAN_SEASONS.includes(season) ? season : null;
}

// #59 Probation students receive 25% fewer hours, rounded up
const reduceOnProbation = (hours, academicStanding) => (academicStanding === ACADEMIC_STANDINGS.PROBATION ? Math.ceil(hours * 0.75) : hours);

// #59 standard allowances. Semesters 1-2 have no stated allowance and use the semester 3-4 value.
export function standardCreditLimit(semester, academicStanding) {
  return reduceOnProbation(semester <= 4 ? 34 : semester <= 6 ? 30 : semester === 7 ? 28 : 24, academicStanding);
}

// #83 The most a student graduating within one year may take in a Winter or Spring, with extra hours
export const GRADUATING_TERM_LIMIT = 34;

// A plan is not executed; it proves the student can finish within one year (#113). So a Winter or Spring may go up
// to 34 hours, and the hours above the standard allowance show how many extra hours (#83) to request for that term
// (team decision, 13 November 2026). Probation students cannot receive an increase (#59, #83).
// Each Winter or Spring moves the student one semester on. A Summer round keeps the semester of the term before it.
export function termCreditLimits(terms, student) {
  const probation = student.academicStanding === ACADEMIC_STANDINGS.PROBATION;
  let semester = student.currentSemester;
  return terms.map((term) => {
    if (!isSummer(term.season)) semester += 1;
    const standardLimit = isSummer(term.season)
      ? reduceOnProbation(SUMMER_ROUND_LIMIT, student.academicStanding)
      : standardCreditLimit(semester, student.academicStanding);
    const creditLimit = isSummer(term.season) || probation ? standardLimit : Math.max(standardLimit, GRADUATING_TERM_LIMIT);
    return { ...term, semester, standardLimit, creditLimit };
  });
}

// #60 The advisor may plan the bachelor project in one Winter or Spring term. That term holds at most two core courses
// and two humanities (bachelorCourseIssue, shared with the schedule builder), and those courses are taken as extra
// hours, so every hour of the term is an extra hour to request. Probation students cannot receive extra hours (#83).
export function withBachelorTerm(terms, bachelorTerm, academicStanding) {
  return terms.map((term) => (term.name === bachelorTerm && !isSummer(term.season)
    ? { ...term, bachelorProject: true, standardLimit: 0,
      creditLimit: academicStanding === ACADEMIC_STANDINGS.PROBATION ? 0 : BACHELOR_HOUR_LIMIT }
    : { ...term, bachelorProject: false }));
}

// Planned hours above the standard allowance: the extra hours to request for that term
export const extraHoursNeeded = (term) => Math.max(0, term.plannedHours - term.standardLimit);

// Seasons a course can be placed in: those of its published offerings (#27). The catalogue has no season of its own;
// a course's season comes from its offerings' terms (team clarification, 4 October 2026).
export function placementSeasons(offeringTermNames = []) {
  const seasons = new Set(offeringTermNames.map((name) => deriveTermDetails(name)?.season));
  return PLAN_SEASONS.filter((season) => seasons.has(season));
}

// What the plan has to cover. Required: every unpassed, non-archived, non-elective curriculum course that is not
// being taken now. Electives are pooled: any unpassed elective of the major fills one of the remaining slots.
// The bachelor project is not a catalogue course (semester 8 is reserved for it); a plan marks its term instead (withBachelorTerm).
export function planRequirements({ student, courses, records, electivesToRegister }) {
  const passed = new Set(records.filter((row) => row.status === 'completed' && PASSING_GRADES.includes(normalizeGermanGrade(row.grade)))
    .map((row) => idOf(row.course)));
  const inProgress = new Set(records.filter((row) => row.status === 'in-progress').map((row) => idOf(row.course)));
  const open = courses.filter((course) => !course.isArchived && !passed.has(idOf(course)) && !inProgress.has(idOf(course))
    && Number.isInteger(recommendedSemester(course, student.major)));
  return {
    passed, inProgress,
    required: open.filter((course) => !isElective(course)),
    electiveOptions: open.filter(isElective),
    electiveSlots: electivesToRegister ?? 0,
  };
}

// Checks a plan's entries. `problems` are placements that are never allowed, so a draft with any is not saved.
// `missing` and the elective count are only allowed to be short while the plan is a draft.
// `terms` already carry the bachelor term's limits (withBachelorTerm); `bachelorTerm` is checked here.
export function evaluatePlan({ terms, entries, requirements, catalogue, seasonsByCourse, exitExamCourseId = null, bachelorTerm = null }) {
  const termIndex = new Map(terms.map((term, index) => [term.name, index]));
  const required = new Map(requirements.required.map((course) => [idOf(course), course]));
  const electives = new Map(requirements.electiveOptions.map((course) => [idOf(course), course]));
  const problems = [];
  const plannedAt = new Map();
  const problem = (code, course, term, message) => problems.push({ code, course: course ? { id: idOf(course), code: course.code } : null, term, message });

  for (const entry of entries) {
    const course = required.get(idOf(entry.course)) ?? electives.get(idOf(entry.course)) ?? catalogue.get(idOf(entry.course));
    const label = course?.code ?? idOf(entry.course);
    if (!termIndex.has(entry.term)) problem('UNKNOWN_TERM', course, entry.term, `${entry.term} is not one of this plan's terms (${terms.map((t) => t.name).join(', ')})`);
    else if (plannedAt.has(idOf(entry.course))) problem('DUPLICATE', course, entry.term, `${label} is placed more than once`);
    else if (!required.has(idOf(entry.course)) && !electives.has(idOf(entry.course))) {
      problem('NOT_REMAINING', course, entry.term, `${label} is not a remaining course for this student`);
    } else plannedAt.set(idOf(entry.course), termIndex.get(entry.term));
  }

  const cleared = (courseId) => requirements.passed.has(courseId) || requirements.inProgress.has(courseId)
    || courseId === (exitExamCourseId && idOf(exitExamCourseId));
  const termHours = terms.map((term) => ({ ...term, plannedHours: 0, courses: [] }));
  const termCourses = terms.map(() => []);
  for (const [courseId, index] of plannedAt) {
    const course = required.get(courseId) ?? electives.get(courseId);
    const term = terms[index];
    termHours[index].plannedHours += creditHours(course);
    termHours[index].courses.push(course.code);
    termCourses[index].push(course);
    const seasons = seasonsByCourse.get(courseId) ?? [];
    if (!seasons.includes(term.season)) {
      problem('SEASON', course, term.name, `${course.code} is not offered in ${term.season}${seasons.length ? ` (offered in ${seasons.join(', ')})` : ''}`);
    }
    // In-progress courses are assumed passed by the end of the current term
    for (const prerequisite of (course.prerequisites ?? []).map(idOf)) {
      if (cleared(prerequisite) || plannedAt.get(prerequisite) < index) continue;
      const name = catalogue.get(prerequisite)?.code ?? prerequisite;
      problem('PREREQUISITE', course, term.name, plannedAt.has(prerequisite)
        ? `${course.code} must come after its prerequisite ${name}` : `${course.code} needs ${name}, which is neither passed nor planned earlier`);
    }
    for (const corequisite of (course.corequisites ?? []).map(idOf)) {
      if (cleared(corequisite) || plannedAt.get(corequisite) <= index) continue;
      const name = catalogue.get(corequisite)?.code ?? corequisite;
      problem('COREQUISITE', course, term.name, `${course.code} needs ${name} in the same term or earlier`);
    }
  }
  for (const term of termHours) {
    if (term.plannedHours > term.creditLimit) {
      problem('CREDIT_LIMIT', null, term.name, `${term.name} has ${term.plannedHours} credit hours; the limit is ${term.creditLimit}`);
    }
  }
  if (bachelorTerm) {
    const index = termIndex.get(bachelorTerm);
    if (index === undefined) {
      problem('BACHELOR_TERM', null, bachelorTerm, `${bachelorTerm} is not one of this plan's terms (${terms.map((t) => t.name).join(', ')})`);
    } else if (!terms[index].bachelorProject) {
      problem('BACHELOR_TERM', null, bachelorTerm, 'The bachelor project can only be planned in a Winter or Spring term');
    } else {
      const issue = bachelorCourseIssue(termCourses[index]);
      if (issue) problem('BACHELOR_COURSES', null, bachelorTerm, `${bachelorTerm}: ${issue}`);
    }
  }
  const plannedElectives = [...plannedAt.keys()].filter((id) => electives.has(id)).length;
  if (plannedElectives > requirements.electiveSlots) {
    problems.push({ code: 'TOO_MANY_ELECTIVES', course: null, term: null,
      message: `${plannedElectives} electives are planned; the student needs ${requirements.electiveSlots}` });
  }

  // An approved exit exam replaces its course, so that course may stay unplaced (#103, #107)
  const missing = requirements.required.filter((course) => !plannedAt.has(idOf(course))
    && idOf(course) !== (exitExamCourseId && idOf(exitExamCourseId))).map((course) => ({ id: idOf(course), code: course.code, name: course.name }));
  return {
    problems, missing,
    electives: { required: requirements.electiveSlots, planned: plannedElectives },
    terms: termHours.map((term) => ({ ...term, extraHoursNeeded: extraHoursNeeded(term) })),
    complete: !problems.length && !missing.length && plannedElectives === requirements.electiveSlots,
  };
}

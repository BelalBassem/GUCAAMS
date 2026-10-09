import { calculateStudentGpa, PASSING_GRADES, normalizeGermanGrade } from './studentGpa.js';
import { deriveTermDetails } from './termDetails.js';

export const idOf = (value) => String(value?._id ?? value);
const passes = (row) => row.status === 'completed' && PASSING_GRADES.includes(normalizeGermanGrade(row.grade));
const regularOrdinal = (name) => {
  const details = deriveTermDetails(name);
  if (!details || !['Winter', 'Spring'].includes(details.season)) return null;
  const year = Number(name.split(' ').at(-1));
  return 2 * year - (details.season === 'Spring' ? 1 : 0);
};
export function intakeFromStudentId(studentId) {
  const match = /^(\d+)-\d{4,5}$/.exec(studentId ?? '');
  if (!match || Number(match[1]) < 1) return null;
  const prefix = Number(match[1]);
  const remainder = (prefix - 1) % 3;
  const winterYear = 2026 + (prefix - remainder - 70) / 3;
  return { prefix, season: ['Winter', 'Spring', 'Summer'][remainder],
    year: winterYear + (remainder ? 1 : 0) };
}
export function expectedTermName(student, semester) {
  const intake = intakeFromStudentId(student.studentId);
  if (!intake) return null;
  // A Summer intake starts its regular curriculum sequence in the following Winter.
  const first = 2 * intake.year - (intake.season === 'Spring' ? 1 : 0);
  const ordinal = first + semester - 1;
  return ordinal % 2 ? `Spring ${(ordinal + 1) / 2}` : `Winter ${ordinal / 2}`;
}
export function recommendedSemester(course, major) {
  if (!(course.majors ?? []).some((value) => idOf(value) === idOf(major))) return null;
  return course.recommendedSemesters?.find((entry) => idOf(entry.major) === idOf(major))?.semester ?? null;
}
export function passingBefore(records, courseId, term, termById, { concurrent = false } = {}) {
  return records.some((row) => {
    if (idOf(row.course) !== idOf(courseId) || !passes(row)) return false;
    const assessment = [...(row.assessmentHistory ?? [])].sort((a, b) => b.attemptNumber - a.attemptNumber)[0];
    const resultTerm = termById.get(idOf(assessment?.term ?? row.term));
    if (!resultTerm) return false;
    return concurrent ? new Date(resultTerm.termEnd) <= new Date(term.termStart)
      : new Date(resultTerm.termEnd) < new Date(term.termStart);
  });
}
export function dependencyBlocks(course, term, records, approvals, termById) {
  const coreqs = new Set((course.corequisites ?? []).map(idOf));
  const dependencies = [...new Set([...(course.prerequisites ?? []).map(idOf), ...coreqs])];
  return dependencies.filter((dependency) => {
    const dual = coreqs.has(dependency) && (course.prerequisites ?? []).some((id) => idOf(id) === dependency);
    const completed = passingBefore(records, dependency, term, termById, { concurrent: dual });
    const concurrent = coreqs.has(dependency) && records.some((row) => idOf(row.course) === dependency
      && idOf(row.term) === idOf(term) && ['in-progress', 'completed'].includes(row.status));
    const approval = approvals.some((row) => !row.revokedAt && idOf(row.course) === idOf(course)
      && idOf(row.prerequisite) === dependency && idOf(row.term) === idOf(term)
      && (row.basis === 'INSTRUCTOR_EXEMPTION' || records.some((record) => idOf(record.course) === dependency
        && PASSING_GRADES.includes(normalizeGermanGrade(record.courseworkGrade))
        && termById.has(idOf(record.term)) && new Date(termById.get(idOf(record.term)).termStart) <= new Date(term.termStart))));
    return coreqs.has(dependency) && !dual ? !concurrent : !completed && !concurrent && !approval;
  });
}

export function calculateStudentStanding({ student, courses, terms, records, approvals = [], asOf = new Date() }) {
  const courseById = new Map(courses.map((row) => [idOf(row), row]));
  const termById = new Map(terms.map((row) => [idOf(row), row]));
  const termByName = new Map(terms.map((row) => [row.name, row]));
  const eligibleRecords = records.map((row) => ({ ...row, course: courseById.get(idOf(row.course)) ?? null }));
  const totals = calculateStudentGpa(eligibleRecords);
  const reasons = new Set((student.advisingReasons ?? []).filter((reason) => ['TRANSFER', 'UNDECLARED_MAJOR'].includes(reason)));
  const evidence = [];
  const configurationIssues = new Set();
  const intake = intakeFromStudentId(student.studentId);
  if (!intake) configurationIssues.add('Student ID has no valid intake prefix');
  if (!Number.isInteger(student.currentSemester) || student.currentSemester < 1 || !student.major) {
    configurationIssues.add('Student major/currentSemester is missing or invalid');
  }
  if (totals.isProbation) reasons.add('PROBATION');
  if (intake?.season === 'Spring') reasons.add('SPRING_INTAKE');
  const passed = new Set(records.filter(passes).map((row) => idOf(row.course)));
  const active = terms.filter((term) => term.isActive && !term.isArchived && regularOrdinal(term.name) !== null);
  if (active.length > 1) configurationIssues.add('More than one active regular term');
  const current = active[0];
  const dueCourses = courses.filter((course) => !course.isArchived
    && recommendedSemester(course, student.major) > 0
    && ((['CORE', 'HUMA'].includes(String(course.courseType).toUpperCase())
      && recommendedSemester(course, student.major) <= student.currentSemester)
      || records.some((row) => idOf(row.course) === idOf(course))));
  const unresolved = [];
  for (const course of dueCourses) {
    if (passed.has(idOf(course))) continue;
    const rows = records.filter((row) => idOf(row.course) === idOf(course));
    const origins = rows.flatMap((row) => [termById.get(idOf(row.originTerm)), termById.get(idOf(row.term))]).filter(Boolean)
      .sort((a, b) => new Date(a.termStart) - new Date(b.termStart));
    const originName = expectedTermName(student, recommendedSemester(course, student.major));
    const origin = origins[0] ?? termByName.get(originName);
    if (!origin) { configurationIssues.add(`Missing curriculum term ${originName} for ${course.code}`); continue; }
    // A missing registration becomes evidence after the drop deadline, not at term opening.
    if (!rows.length && asOf < new Date(new Date(origin.termStart).getTime() + 28 * 86400000)) continue;
    const finals = terms.filter((term) => term.makeupAttemptNumber === 2
      && (term.makeupForTerms ?? []).some((id) => idOf(id) === idOf(origin)));
    if (finals.length !== 1) {
      configurationIssues.add(`Expected one second-makeup term for ${origin.name}`);
    }
    const deadline = finals.length === 1 ? new Date(finals[0].termEnd) : null;
    const overdue = Boolean(deadline && asOf > deadline);
    const item = { courseId: idOf(course), courseCode: course.code, originTermId: idOf(origin),
      originTerm: origin.name, deadline: deadline?.toISOString() ?? null, overdue,
      source: !rows.length ? 'UNREGISTERED' : rows.some((row) => row.status === 'unattended') ? 'UNATTENDED' : 'UNPASSED',
      grades: [...new Set(rows.map((row) => normalizeGermanGrade(row.grade)).filter(Boolean))] };
    unresolved.push(item);
    evidence.push(item);
  }
  if (unresolved.filter((row) => row.overdue).length >= 3) reasons.add('FAILED_COURSES');
  if (current) {
    for (const course of dueCourses.filter((row) => recommendedSemester(row, student.major) === student.currentSemester)) {
      if (passed.has(idOf(course))) continue;
      const blocked = dependencyBlocks(course, current, records, approvals, termById)
        .filter((dependency) => (course.prerequisites ?? []).some((id) => idOf(id) === dependency)
          && unresolved.some((row) => row.courseId === dependency && row.overdue));
      if (blocked.length) {
        reasons.add('PREREQUISITE_BLOCKED');
        evidence.push({ courseId: idOf(course), source: 'PREREQUISITE_BLOCKED', prerequisites: blocked, termId: idOf(current) });
      }
    }
  }
  for (const row of records) {
    if (!['in-progress', 'completed'].includes(row.status)) continue;
    const course = courseById.get(idOf(row.course));
    const term = termById.get(idOf(row.term));
    if (!term) { configurationIssues.add(`Missing record term ${idOf(row.term)}`); continue; }
    const first = intake ? regularOrdinal(expectedTermName(student, 1)) : null;
    const ordinal = regularOrdinal(term.name);
    if (course && first !== null && ordinal !== null && recommendedSemester(course, student.major) > ordinal - first + 1) {
      reasons.add('ADVANCED_COURSES');
      evidence.push({ source: 'ADVANCED_COURSES', courseId: idOf(course), termId: idOf(term) });
    }
  }
  return { gpa: totals.gpa, role: reasons.size ? 'advising_student' : student.role,
    advisingReasons: [...reasons].sort(), advisingEvidence: evidence.map((item) => ({ ...item,
      courseCode: courseById.get(item.courseId)?.code,
      courseName: courseById.get(item.courseId)?.name,
      ...(item.termId ? { termName: termById.get(item.termId)?.name } : {}),
      ...(item.prerequisites ? { prerequisiteCodes: item.prerequisites.map((id) => courseById.get(id)?.code).filter(Boolean) } : {}),
    })),
    standingConfigurationIssues: [...configurationIssues].sort() };
}

export function standingChanges(student, standing, { trigger = 'RECALCULATION', asOf = new Date() } = {}) {
  const changes = {};
  for (const field of ['gpa', 'role', 'advisingReasons', 'advisingEvidence', 'standingConfigurationIssues']) {
    const previous = field === 'gpa' ? student.gpa : student[field] ?? (field === 'role' ? student.role : []);
    if (JSON.stringify(previous) !== JSON.stringify(standing[field])) changes[field] = standing[field];
  }
  if (changes.role || changes.advisingReasons) {
    changes.classificationHistory = [...(student.classificationHistory ?? []), { at: asOf, trigger,
      previousRole: student.role, role: standing.role, previousReasons: student.advisingReasons ?? [], reasons: standing.advisingReasons }];
  }
  return changes;
}

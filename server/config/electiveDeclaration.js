import { idOf, scheduleError } from './generatedTimetable.js';
import { electiveTermCount, isElective } from './electiveProgress.js';

export function declarationAllowance({ student, major, progress, records, courses, termId, selections = [] }) {
  if (!progress.configured) throw scheduleError('Configure the major elective requirements first', 'ELECTIVE_REQUIREMENTS_REQUIRED');
  const eligible = new Set(courses.filter((course) => isElective(course) && course.majors?.some((id) => idOf(id) === idOf(student.major))).map(idOf));
  const managed = new Set(selections.map((row) => idOf(row.academicRecord)));
  const passed = new Set(progress.passedCourseIds);
  const otherActive = new Set(records.filter((row) => row.status === 'in-progress' && eligible.has(idOf(row.course))
    && !passed.has(idOf(row.course)) && !(idOf(row.term) === idOf(termId) && managed.has(idOf(row)))).map((row) => idOf(row.course)));
  const termLimit = Math.min(electiveTermCount(major, student.currentSemester), student.currentSemester > 10 ? 2 : Infinity);
  return Math.min(termLimit, Math.max(0, progress.requiredTotal - progress.passedCount - otherActive.size));
}
export function validateDeclarationSelections(selections, schedule, count, { allowFewer = false } = {}) {
  if (!schedule || schedule.publicationStatus !== 'published') throw scheduleError('Published elective schedules are not available for your assigned group', 'ELECTIVES_UNAVAILABLE');
  if (count < 1) throw scheduleError('Your remaining elective requirement is already passed or registered', 'ELECTIVE_REQUIREMENT_FILLED');
  if ((!allowFewer && selections.length !== count) || (allowFewer && (selections.length < 1 || selections.length > count))
    || new Set(selections.map((row) => row.blockNumber)).size !== selections.length
    || new Set(selections.map((row) => row.offeringId)).size !== selections.length) throw scheduleError(`Choose ${count} distinct elective(s), at most one per block`, 'INVALID_ELECTIVE_SELECTION', 400);
  for (const row of selections) if (!schedule.blocks.some((block) => block.blockNumber === row.blockNumber
    && block.options.some((option) => idOf(option.courseOffering) === idOf(row.offeringId)))) throw scheduleError('An elective choice is no longer available in this block', 'ELECTIVE_OPTIONS_CHANGED');
}
export const sameDeclarationSelections = (requested, saved) => requested.length === saved.length && requested.every((row) => saved.some((entry) =>
  entry.blockNumber === row.blockNumber && idOf(entry.courseOffering) === row.offeringId));
export function assertRegistrationDropAllowed(record, term, asOf) {
  if (!record || record.status !== 'in-progress' || record.grade || record.assessmentHistory?.length || record.courseworkGrade || record.gradeCorrections?.length) throw scheduleError('Only ungraded registrations can be dropped', 'GRADED_REGISTRATION');
  if (!term || asOf > new Date(new Date(term.termStart).getTime() + 28 * 86400000)) throw scheduleError('The four-week drop deadline has passed', 'DROP_DEADLINE');
}

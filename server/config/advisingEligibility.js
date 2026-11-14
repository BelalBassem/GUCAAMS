import Course from '../models/courseModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import PrerequisiteApproval from '../models/prerequisiteApprovalModel.js';
import MandatoryRemoval from '../models/mandatoryCourseRemovalRequestModel.js';
import Major from '../models/majorModel.js';
import AcademicTerm from '../models/termModel.js';
import { idOf } from './generatedTimetable.js';
import { PASSING_GRADES, FAILURE_GRADES, normalizeGermanGrade, academicStandingForGpa } from './studentGpa.js';
import { creditHours, standardCreditLimit } from './graduationPlanning.js';
import { calculateElectiveProgress, electiveTermCount, isElective } from './electiveProgress.js';
import { isMandatoryBacklogCourse, mandatoryCurriculumSemester } from './mandatoryCourses.js';
import { BACHELOR_HOUR_LIMIT } from './bachelorProject.js';

const attendedGrades = new Set([...PASSING_GRADES, 'F', 'FF', 'FX']);
const endedBefore = (term, start) => term?.termEnd != null && new Date(term.termEnd).getTime() < start;
const validPeriod = (term) => term?.termStart != null && term.termEnd != null
  && Number.isFinite(new Date(term.termStart).getTime()) && Number.isFinite(new Date(term.termEnd).getTime())
  && new Date(term.termStart) <= new Date(term.termEnd);
export const curriculumSemester = (course, major) => course.recommendedSemesters
  ?.find((entry) => idOf(entry.major) === idOf(major))?.semester ?? null;

// Do not let a later makeup result rewrite eligibility in an earlier draft term.
export function priorAcademicRecords(records, termStart) {
  for (const record of records.filter((row) => row.status === 'completed')) {
    if (!validPeriod(record.term)) {
      throw Object.assign(new Error('Completed academic records require a valid enrollment term'), { status: 409, code: 'ACADEMIC_HISTORY_INVALID' });
    }
    if (new Set((record.assessmentHistory ?? []).map((attempt) => attempt.attemptNumber)).size !== (record.assessmentHistory?.length ?? 0)
      || (record.assessmentHistory ?? []).some((attempt) => ![0, 1, 2].includes(attempt.attemptNumber) || !validPeriod(attempt.term))) {
      throw Object.assign(new Error('Assessment history requires valid attempts and academic terms'), { status: 409, code: 'ACADEMIC_HISTORY_INVALID' });
    }
  }
  return records.filter((record) => record.status === 'completed' && endedBefore(record.term, termStart)).map((record) => {
    if (!record.assessmentHistory?.length) return record;
    const assessments = record.assessmentHistory.filter((attempt) => endedBefore(attempt.term, termStart))
      .sort((a, b) => new Date(a.term.termEnd) - new Date(b.term.termEnd) || a.attemptNumber - b.attemptNumber);
    return { ...record, assessmentHistory: assessments, grade: assessments.at(-1)?.grade ?? null };
  });
}

export function hasPriorAttendance(record) {
  // Registration or a makeup grade alone is not evidence of original attendance.
  const grade = record.assessmentHistory?.length
    ? record.assessmentHistory.find((attempt) => attempt.attemptNumber === 0)?.grade : record.grade;
  return attendedGrades.has(normalizeGermanGrade(grade));
}

export async function readAdvisingEligibility({ draft, student, term }, session = null) {
  const courses = await Course.find({ majors: student.major }).session(session).lean();
  const rawRecords = await AcademicRecord.find({ student: draft.student })
    .populate('term assessmentHistory.term', 'name termStart termEnd').session(session).lean();
  const records = priorAcademicRecords(rawRecords, new Date(term.termStart).getTime());
  if (records.some((record) => ![...PASSING_GRADES, ...FAILURE_GRADES].includes(normalizeGermanGrade(record.grade)))) {
    throw Object.assign(new Error('Completed academic records require recognized final grades'), { status: 409, code: 'ACADEMIC_HISTORY_INVALID' });
  }
  const approvals = await PrerequisiteApproval.find({ student: draft.student, term: draft.academicTerm,
    basis: 'INSTRUCTOR_EXEMPTION', isActive: true, revokedAt: { $exists: false } }).session(session).lean();
  // Approved requests exclude courses from this draft's term only; their
  // academic completion obligations remain mandatory in subsequent terms.
  const mandatoryExemptions = new Set((await MandatoryRemoval.distinct('course', { draft: draft._id, student: draft.student,
    academicTerm: draft.academicTerm, status: 'APPROVED' }).session(session)).map(idOf));
  const passed = new Set(records.filter((row) => PASSING_GRADES.includes(normalizeGermanGrade(row.grade))).map((row) => idOf(row.course)));
  const attended = new Set(records.filter(hasPriorAttendance).map((row) => idOf(row.course)));
  const history = new Map();
  for (const record of records) history.set(idOf(record.course), [...(history.get(idOf(record.course)) ?? []), record]);
  let electiveProgress = null; let electiveLimit = 0;
  if (draft.semesterNumber >= 9) {
    const major = await Major.findById(student.major).session(session).lean();
    const terms = await AcademicTerm.find({}).session(session).lean();
    electiveProgress = calculateElectiveProgress({ student: { ...student, currentSemester: draft.semesterNumber },
      major, courses, records, terms, asOf: new Date(term.termStart) });
    const activeElsewhere = new Set(rawRecords.filter((row) => row.status === 'in-progress'
      && idOf(row.term) !== idOf(draft.academicTerm) && courses.some((course) => isElective(course) && idOf(course) === idOf(row.course))
      && !passed.has(idOf(row.course))).map((row) => idOf(row.course)));
    electiveLimit = electiveProgress.configured ? Math.max(0, Math.min(electiveTermCount(major, draft.semesterNumber),
      draft.semesterNumber > 10 ? 2 : Infinity, electiveProgress.remainingCount - activeElsewhere.size)) : 0;
  }
  return { courses, records, rawRecords, history, approvals, passed, attended, mandatoryExemptions, electiveProgress, electiveLimit };
}

export function courseEligibility(course, context, academic) {
  const { student, draft } = context;
  if (!course || course.isArchived || !course.majors?.some((major) => idOf(major) === idOf(student.major))) return 'COURSE_UNAVAILABLE';
  if (academic.passed.has(idOf(course))) return 'COURSE_ALREADY_PASSED';
  if (academic.mandatoryExemptions.has(idOf(course))) return 'MANDATORY_REMOVAL_APPROVED';
  if ((course.prerequisites ?? []).some((prerequisite) => !academic.attended.has(idOf(prerequisite))
    && !academic.approvals.some((approval) => idOf(approval.course) === idOf(course)
      && idOf(approval.prerequisite) === idOf(prerequisite)))) return 'PREREQUISITE_UNMET';
  if (isElective(course)) return draft.semesterNumber >= 9 && academic.electiveLimit > 0 ? null : 'ELECTIVE_REQUIREMENT_UNAVAILABLE';
  const semester = curriculumSemester(course, student.major);
  if (!Number.isInteger(semester) || semester < 1 || semester > draft.semesterNumber) return 'SEMESTER_PROGRESSION';
  if (semester % 2 !== draft.semesterNumber % 2) return 'SEASON_MISMATCH';
  return null;
}

export function isMandatory(course, { draft, student }, academic) {
  return mandatoryCurriculumSemester(course, student.major, draft.semesterNumber) !== null
    && isMandatoryBacklogCourse(course, academic.history.get(idOf(course)) ?? []);
}

export function courseOptions(context, academic, offerings) {
  const mandatory = []; const nonMandatory = []; const elective = [];
  for (const offering of offerings) {
    const course = offering.course;
    if (idOf(offering.term) !== idOf(context.draft.academicTerm) || offering.publicationStatus !== 'published'
      || courseEligibility(course, context, academic)) continue;
    const row = { courseId: idOf(course), offeringId: idOf(offering), code: course.code, name: course.name,
      creditHours: creditHours(course), recommendedSemester: curriculumSemester(course, context.student.major),
      lectureHours: course.lectureHours, tutorialHours: course.tutorialHours, labHours: course.labHours,
      mandatoryExemptForTerm: academic.mandatoryExemptions.has(idOf(course)) };
    if (isElective(course)) elective.push({ ...row, blockNumber: offering.electiveBlock });
    else (isMandatory(course, context, academic) ? mandatory : nonMandatory).push(row);
  }
  const order = (a, b) => a.recommendedSemester - b.recommendedSemester || a.code.localeCompare(b.code);
  return { mandatory: mandatory.sort(order), nonMandatory: nonMandatory.sort(order), elective: elective.sort(order),
    electiveRequirement: academic.electiveProgress && { ...academic.electiveProgress, allowedSelectionCount: academic.electiveLimit } };
}

export function creditSummary(draft, student, offerings, funding = { approved: 0, unpaid: 0, paid: 0, byOffering: {} }) {
  const selectedIds = new Set([...(draft.mandatoryOfferingIds ?? []), ...(draft.nonMandatoryOfferingIds ?? []),
    ...(draft.selectedMeetings ?? []).map((row) => row.offeringId)].map(idOf));
  const selected = offerings.filter((row) => selectedIds.has(idOf(row)) && row.course)
    .reduce((sum, row) => sum + creditHours(row.course), 0);
  const configured = Number.isSafeInteger(draft.semesterNumber) && draft.semesterNumber >= 3;
  const standard = configured ? standardCreditLimit(draft.semesterNumber, 'Good Standing') : null;
  const base = configured ? standardCreditLimit(draft.semesterNumber, academicStandingForGpa(student.gpa)) : null;
  const extra = base === standard && configured ? funding.paid : 0;
  const allowed = configured
    ? (draft.bachelorProject ? Math.min(BACHELOR_HOUR_LIMIT, extra) : Math.min(34, base + extra))
    : null;
  const fundedSelected = extra ? offerings.filter((row) => selectedIds.has(idOf(row)) && row.course)
    .reduce((sum, row) => sum + Math.min(creditHours(row.course), funding.byOffering[idOf(row)] ?? 0), 0) : 0;
  return { selected, standard, base, allowed, extra, approvedExtra: funding.approved, unpaidExtra: funding.unpaid,
    fundedSelected, remaining: configured ? allowed - selected : null };
}

export function removalEvidence(courseId, academic) {
  const failed = new Set(academic.records.filter((row) => FAILURE_GRADES.includes(normalizeGermanGrade(row.grade))
    && !academic.passed.has(idOf(row.course))).map((row) => idOf(row.course)));
  const attempts = (academic.history.get(idOf(courseId)) ?? []).flatMap((row) => row.assessmentHistory ?? [])
    .map((attempt) => ({ attemptNumber: attempt.attemptNumber, grade: attempt.grade, term: attempt.term }));
  return { completedCreditHours: academic.courses.filter((course) => academic.passed.has(idOf(course)))
    .reduce((sum, course) => sum + creditHours(course), 0), unpassedFailedCourseCount: failed.size,
    firstMakeupEntitlement: true, secondMakeupFailureCountEligible: failed.size >= 1 && failed.size <= 2,
    enrollments: (academic.history.get(idOf(courseId)) ?? []).map((row) => ({ term: row.term, grade: row.grade,
      hasAssessmentHistory: Boolean(row.assessmentHistory?.length) })),
    assessments: attempts, restrictedPairsRequireCoordinatorReview: true };
}

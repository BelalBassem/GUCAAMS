import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import AcademicRecord from '../models/academicRecordModel.js';
import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { idOf, scheduleError } from '../config/generatedTimetable.js';
import { calculateElectiveProgress } from '../config/electiveProgress.js';
import { declarationAllowance, validateDeclarationSelections, sameDeclarationSelections, assertRegistrationDropAllowed } from '../config/electiveDeclaration.js';
import { lockStudentForAcademicRecords, validateEnrollment, enrollmentOrigin } from './academicRecordWriteService.js';
import { readStandingContext, recalculateLockedStudentStanding } from './studentStandingService.js';
import { dependencyBlocks } from '../config/studentStanding.js';
import { readTemplateSessions, readAssignedSchedule, scheduleSlots } from './generatedScheduleReadService.js';
import { assertNormalSeatCapacity } from '../config/advisingSeats.js';

async function activeTerm(session = null) {
  const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).session(session).lean();
  if (!term || term.makeupAttemptNumber) throw scheduleError('No active regular academic term is available', 'ACTIVE_TERM_REQUIRED');
  return term;
}
async function declarationContext(student, term, session) {
  const history = await readStandingContext(student._id, session);
  const major = history.majors.find((row) => idOf(row) === idOf(student.major));
  const progress = calculateElectiveProgress({ student, major, ...history });
  const assignment = await StudentSchedule.findOne({ student: student._id, academicTerm: term._id }).session(session).lean();
  const saved = await ElectiveDeclaration.findOne({ student: student._id, academicTerm: term._id }).session(session);
  const schedule = assignment ? await ElectiveSchedule.findOne({ academicTerm: term._id, major: assignment.major,
    semesterNumber: assignment.semesterNumber, groupNumber: assignment.groupNumber, tutorialNumber: assignment.tutorialNumber }).session(session).lean() : null;
  return { history, major, progress, assignment, saved, schedule };
}
async function declarationOptions(context, term, session = null) {
  const { history, progress, saved, schedule } = context;
  const published = schedule?.publicationStatus === 'published';
  const offerings = published ? await CourseOffering.find({ _id: { $in: schedule.offeringIds } }).populate('course').session(session).lean() : [];
  const termById = new Map(history.terms.map((row) => [idOf(row), row]));
  const availability = offerings.map((offering) => {
    const passed = progress.passedCourseIds.includes(idOf(offering.course));
    const blocked = dependencyBlocks(offering.course, term, history.records, history.approvals, termById);
    const registeredElsewhere = history.records.some((row) => row.status === 'in-progress' && idOf(row.course) === idOf(offering.course)
      && !(saved?.selections.some((entry) => idOf(entry.academicRecord) === idOf(row))));
    const concurrent = blocked.filter((dependency) => offering.course.corequisites?.some((id) => idOf(id) === dependency)
      && offerings.some((alternative) => idOf(alternative.course) === dependency && alternative.electiveBlock !== offering.electiveBlock));
    const blockedPrerequisites = blocked.filter((dependency) => !concurrent.includes(dependency));
    return { offeringId: idOf(offering), courseId: idOf(offering.course), code: offering.course.code, name: offering.course.name,
      blockNumber: offering.electiveBlock, requiredConcurrentCourseIds: concurrent, eligible: !passed && !blockedPrerequisites.length && !registeredElsewhere,
      reason: passed ? 'Already passed' : blockedPrerequisites.length ? 'Prerequisites/corequisites are not satisfied' : registeredElsewhere ? 'Already registered'
        : concurrent.length ? `Requires concurrent selection: ${concurrent.map((id) => history.courses.find((course) => idOf(course) === id)?.code).join(', ')}` : null };
  });
  return { availability, published };
}
function availableDeclarationCount(student, context, term, availability) {
  const { major, progress, history, saved } = context;
  const target = progress.configured ? declarationAllowance({ student, major, progress, records: history.records,
    courses: history.courses, termId: term._id, selections: saved?.selections ?? [] }) : 0;
  return { target, count: Math.min(target, new Set(availability.filter((row) => row.eligible).map((row) => row.blockNumber)).size) };
}
export async function getElectiveDeclaration(studentId, { asOf = new Date() } = {}) {
  const student = await User.findById(studentId).lean();
  if (!student || !['normal_student', 'advising_student'].includes(student.role)) throw scheduleError('Only students can view their elective declaration', 'FORBIDDEN', 403);
  const term = await activeTerm();
  const context = await declarationContext(student, term, null);
  if (student.currentSemester < 9 && !context.saved) throw scheduleError('Elective declaration is available from semester 9', 'ELECTIVE_SEMESTER_REQUIRED', 403);
  const { history, progress, assignment, saved, schedule } = context;
  const { availability, published } = await declarationOptions(context, term);
  const addDeadline = new Date(new Date(term.teachingStart).getTime() + 14 * 86400000);
  const dropDeadline = new Date(new Date(term.termStart).getTime() + 28 * 86400000);
  const normal = student.role === 'normal_student' && student.isActive && student.currentSemester >= 9;
  const assigned = await readAssignedSchedule(studentId, { term, allowUnassigned: true });
  const { target, count: allowance } = availableDeclarationCount(student, context, term, availability);
  const recordById = new Map(history.records.map((row) => [idOf(row), row]));
  const courseById = new Map(history.courses.map((row) => [idOf(row), row]));
  return { term: { id: idOf(term), name: term.name }, progress, assignment, revision: saved?.revision ?? 0,
    selections: (saved?.selections ?? []).map((row) => ({ blockNumber: row.blockNumber, offeringId: idOf(row.courseOffering),
      code: courseById.get(idOf(recordById.get(idOf(row.academicRecord))?.course))?.code ?? 'Unknown course',
      name: courseById.get(idOf(recordById.get(idOf(row.academicRecord))?.course))?.name ?? '',
      recordId: idOf(row.academicRecord), droppable: normal && asOf <= dropDeadline && history.records.some((record) =>
        idOf(record) === idOf(row.academicRecord) && record.status === 'in-progress' && !record.grade && !record.courseworkGrade
        && !record.assessmentHistory?.length && !record.gradeCorrections?.length) })),
    allowedSelectionCount: allowance, minimumSelectionCount: student.currentSemester > 10 ? Math.min(1, allowance) : allowance,
    blocks: published ? schedule.blocks.map((row) => ({ blockNumber: row.blockNumber,
      lecture: row.lecture, tutorial: row.tutorial, options: availability.filter((option) => option.blockNumber === row.blockNumber) })) : [],
    addDeadline: addDeadline.toISOString(), dropDeadline: dropDeadline.toISOString(),
    editable: Boolean(normal && assignment && published && progress.configured && allowance > 0 && asOf <= addDeadline),
    state: !normal ? 'READ_ONLY' : !progress.configured ? 'REQUIREMENTS_UNCONFIGURED' : !assignment ? 'NO_ASSIGNMENT'
      : !published ? 'ELECTIVES_UNPUBLISHED' : target === 0 ? 'REQUIREMENT_FILLED' : allowance === 0 ? 'NO_OPTIONS' : asOf > addDeadline ? 'REGISTRATION_CLOSED' : 'OPEN',
    coreSessions: assigned?.sessions.filter((row) => row.courseType?.trim().toUpperCase() !== 'ELECTIVE') ?? [],
    electiveSessions: published ? await readTemplateSessions([schedule]) : [], slots: scheduleSlots };
}
export async function saveElectiveDeclaration(studentId, { selections, revision }, { asOf = new Date() } = {}) {
  const term = await activeTerm();
  await ElectiveDeclaration.init(); await AcademicRecord.init();
  await withOfferingTermTransaction(term._id, async (session) => {
    const currentTerm = await activeTerm(session);
    if (idOf(term) !== idOf(currentTerm)) throw scheduleError('The active term changed; reload', 'SCHEDULE_CHANGED');
    const student = await lockStudentForAcademicRecords(studentId, session);
    if (student.role !== 'normal_student' || !student.isActive || student.currentSemester < 9) throw scheduleError('Only active normal students in semester 9 or above can declare electives', 'FORBIDDEN', 403);
    const context = await declarationContext(student, term, session);
    const { history, progress, assignment, saved, schedule } = context;
    if (!assignment || idOf(assignment.major) !== idOf(student.major) || assignment.semesterNumber !== student.currentSemester) throw scheduleError('An assigned schedule matching your current major and semester is required', 'NO_ASSIGNMENT');
    if (saved && sameDeclarationSelections(selections, saved.selections)) return;
    if ((saved?.revision ?? 0) !== revision) throw scheduleError('Your declaration changed; reload before saving', 'DECLARATION_CHANGED');
    if (asOf > new Date(new Date(term.teachingStart).getTime() + 14 * 86400000)) throw scheduleError('The two-week add deadline has passed', 'ADD_DEADLINE');
    const { availability } = await declarationOptions(context, term, session);
    for (const choice of selections) {
      const option = availability.find((row) => row.offeringId === choice.offeringId && row.blockNumber === choice.blockNumber);
      if (option && !option.eligible) throw scheduleError(option.reason, 'ELECTIVE_INELIGIBLE');
    }
    const { count: allowance } = availableDeclarationCount(student, context, term, availability);
    validateDeclarationSelections(selections, schedule, allowance, { allowFewer: student.currentSemester > 10 });
    const offerings = await CourseOffering.find({ _id: { $in: selections.map((row) => row.offeringId) } }).populate('course').session(session);
    const staged = []; const final = [];
    for (const old of saved?.selections ?? []) {
      if (selections.some((row) => row.offeringId === idOf(old.courseOffering))) continue;
      const record = await AcademicRecord.findById(old.academicRecord).session(session);
      assertRegistrationDropAllowed(record, term, asOf);
      await AcademicRecord.deleteOne({ _id: record._id }, { session });
    }
    for (const choice of selections) {
      const offering = offerings.find((row) => idOf(row) === choice.offeringId);
      if (!offering || idOf(offering.term) !== idOf(term) || offering.publicationStatus !== 'published'
        || !offering.course || offering.course.isArchived || offering.electiveBlock !== choice.blockNumber) throw scheduleError('An offering is no longer available', 'ELECTIVE_OPTIONS_CHANGED');
      const retained = saved?.selections.find((row) => idOf(row.courseOffering) === choice.offeringId);
      if (progress.passedCourseIds.includes(idOf(offering.course))) throw scheduleError('A passed elective cannot be retaken', 'ELECTIVE_ALREADY_PASSED');
      if (retained) { final.push({ ...retained.toObject(), blockNumber: choice.blockNumber }); continue; }
      if (history.records.some((row) => row.status === 'in-progress' && idOf(row.course) === idOf(offering.course))) throw scheduleError('This elective is already registered', 'DUPLICATE_REGISTRATION');
      const record = new AcademicRecord({ student: studentId, course: offering.course._id, term: term._id,
        originTerm: await enrollmentOrigin(student, offering.course._id, term, session), status: 'in-progress' });
      staged.push(record); final.push({ blockNumber: choice.blockNumber, courseOffering: offering._id, academicRecord: record._id });
    }
    await validateEnrollment(student, staged, term._id, session, asOf);
    for (const record of staged) await record.save({ session });
    const declaration = saved ?? new ElectiveDeclaration({ student: studentId, academicTerm: term._id });
    declaration.selections = final; declaration.revision += 1;
    await declaration.save({ session });
    await assertNormalSeatCapacity(term._id, session);
    await recalculateLockedStudentStanding(student, session, { asOf, trigger: 'ELECTIVE_DECLARATION' });
  }, { lockCurriculum: true });
  return getElectiveDeclaration(studentId, { asOf });
}
export async function dropDeclaredElective(studentId, blockNumber, revision, { asOf = new Date() } = {}) {
  const term = await activeTerm();
  await withOfferingTermTransaction(term._id, async (session) => {
    const currentTerm = await activeTerm(session);
    if (idOf(currentTerm) !== idOf(term)) throw scheduleError('The active term changed; reload', 'SCHEDULE_CHANGED');
    const student = await lockStudentForAcademicRecords(studentId, session);
    if (student.role !== 'normal_student' || !student.isActive || student.currentSemester < 9) throw scheduleError('Only active normal students can change declarations', 'FORBIDDEN', 403);
    const declaration = await ElectiveDeclaration.findOne({ student: studentId, academicTerm: term._id }).session(session);
    if (!declaration || declaration.revision !== revision) throw scheduleError('Your declaration changed; reload', 'DECLARATION_CHANGED');
    const selected = declaration.selections.find((row) => row.blockNumber === blockNumber);
    if (!selected) throw scheduleError('No declared elective in this block', 'NOT_FOUND', 404);
    const record = await AcademicRecord.findById(selected.academicRecord).session(session);
    assertRegistrationDropAllowed(record, term, asOf);
    await AcademicRecord.deleteOne({ _id: record._id }, { session });
    declaration.selections = declaration.selections.filter((row) => row.blockNumber !== blockNumber); declaration.revision++;
    await declaration.save({ session });
    await recalculateLockedStudentStanding(student, session, { asOf, trigger: 'ELECTIVE_DROP' });
  }, { lockCurriculum: true });
  return getElectiveDeclaration(studentId, { asOf });
}

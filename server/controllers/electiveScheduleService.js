import ElectiveSchedule from '../models/electiveScheduleModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { sameCohort, idOf, scheduleError, CAPACITIES } from '../config/generatedTimetable.js';
import { electiveTermCount, electiveRequirements } from '../config/electiveProgress.js';
import { placeElectiveSchedules, validateElectiveSchedules, sameTutorial } from '../config/electiveTimetable.js';
import { termState } from './generatedScheduleTemplateService.js';
import { readTemplateSessions, scheduleSlots } from './generatedScheduleReadService.js';
import { assertNoDraftTemplateReferences } from '../config/advisingSeats.js';

const plain = (row) => row.toObject ? row.toObject() : row;
async function available(cohort, session) {
  const term = await AcademicTerm.findById(cohort.academicTerm).session(session);
  if (!term) throw scheduleError('Term not found', 'NOT_FOUND', 404);
  if (!term.isActive || term.isArchived || term.makeupAttemptNumber) throw scheduleError('Electives require the active regular academic term', 'ACTIVE_TERM_REQUIRED');
  if (cohort.semesterNumber < 9) throw scheduleError('Elective schedules require semester 9 or above', 'ELECTIVE_SEMESTER_REQUIRED', 400);
  const major = await Major.findById(cohort.major).session(session);
  if (!major) throw scheduleError('Major not found', 'NOT_FOUND', 404);
  if (!electiveRequirements(major)) throw scheduleError('Configure this major’s elective requirements first', 'ELECTIVE_REQUIREMENTS_REQUIRED');
  return major;
}
export async function generateElectives(cohort) {
  await ElectiveSchedule.init();
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    const major = await available(cohort, session);
    const state = await termState(cohort.academicTerm, session);
    if (state.electives.some((row) => sameCohort(row, cohort))) throw scheduleError('Elective schedules already exist for this cohort', 'TEMPLATES_EXIST');
    const tutorials = state.tutorials.filter((row) => sameCohort(row, cohort));
    if (!tutorials.length) throw scheduleError('Generate core lecture and tutorial templates first', 'TUTORIALS_REQUIRED');
    const documents = placeElectiveSchedules({ cohort, tutorials, core: [...state.lectures, ...state.tutorials],
      offerings: state.offerings, rooms: state.rooms, existing: state.electives, blockCount: electiveTermCount(major, cohort.semesterNumber) });
    validateElectiveSchedules([...state.electives, ...documents], [...state.lectures, ...state.tutorials], state.offerings, state.rooms, state.majors);
    const models = documents.map((row) => new ElectiveSchedule(row));
    for (const row of models) await row.save({ session });
    return { schedules: models.map(plain), count: models.length };
  }, { lockCurriculum: true });
}
export async function listElectives(cohort) {
  return { schedules: await ElectiveSchedule.find(cohort).sort({ groupNumber: 1, tutorialNumber: 1 }).lean(), slots: scheduleSlots, capacities: CAPACITIES };
}
export async function getElectiveSchedule(id) {
  const schedule = await ElectiveSchedule.findById(id).lean();
  if (!schedule) throw scheduleError('Elective schedule not found', 'NOT_FOUND', 404);
  const state = await termState(schedule.academicTerm, null);
  const core = [...state.lectures, ...state.tutorials].filter((row) => sameCohort(row, schedule)
    && row.groupNumber === schedule.groupNumber && (row.tutorialNumber == null || row.tutorialNumber === schedule.tutorialNumber));
  return { schedule, coreSessions: await readTemplateSessions(core), sessions: await readTemplateSessions([schedule]),
    offerings: state.offerings.filter((row) => schedule.offeringIds.map(idOf).includes(idOf(row))), rooms: state.rooms,
    slots: scheduleSlots, capacities: CAPACITIES };
}
export async function editElectives(id, { blocks, revision }) {
  const initial = await ElectiveSchedule.findById(id).select('academicTerm');
  if (!initial) throw scheduleError('Elective schedule not found', 'NOT_FOUND', 404);
  await withOfferingTermTransaction(initial.academicTerm, async (session) => {
    const document = await ElectiveSchedule.findById(id).session(session);
    if (!document) throw scheduleError('Elective schedule not found', 'NOT_FOUND', 404);
    await available(document, session);
    await assertNoDraftTemplateReferences(document.academicTerm, [document._id], session);
    if (document.publicationStatus === 'published') throw scheduleError('Published elective schedules cannot be edited', 'SCHEDULE_PUBLISHED');
    if (document.__v !== revision) throw scheduleError('Elective schedule changed; reload and try again', 'SCHEDULE_CHANGED');
    const state = await termState(document.academicTerm, session);
    document.blocks = blocks;
    await document.validate();
    validateElectiveSchedules([...state.electives.filter((row) => idOf(row) !== idOf(document)), plain(document)],
      [...state.lectures, ...state.tutorials], state.offerings, state.rooms, state.majors);
    await document.save({ session });
  }, { lockCurriculum: true });
  return getElectiveSchedule(id);
}
export async function publishElectives(cohort) {
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    await available(cohort, session);
    const state = await termState(cohort.academicTerm, session);
    const schedules = state.electives.filter((row) => sameCohort(row, cohort));
    const tutorials = state.tutorials.filter((row) => sameCohort(row, cohort));
    if (!tutorials.length || schedules.length !== tutorials.length || tutorials.some((row) => !schedules.some((schedule) => sameTutorial(schedule, row)))) {
      throw scheduleError('Every tutorial group needs its elective schedule before publication', 'TUTORIALS_REQUIRED');
    }
    validateElectiveSchedules(state.electives, [...state.lectures, ...state.tutorials], state.offerings, state.rooms, state.majors);
    await ElectiveSchedule.updateMany(cohort, { $set: { publicationStatus: 'published' }, $inc: { __v: 1 } }, { session });
    return { publishedCount: schedules.length };
  }, { lockCurriculum: true });
}
export async function deleteElectives(cohort) {
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    await available(cohort, session);
    const sources = await ElectiveSchedule.find(cohort).select('_id').session(session).lean();
    await assertNoDraftTemplateReferences(cohort.academicTerm, sources.map((row) => row._id), session);
    const assignments = await StudentSchedule.find(cohort).session(session).lean();
    if (assignments.length && await ElectiveDeclaration.exists({ academicTerm: cohort.academicTerm,
      student: { $in: assignments.map((row) => row.student) }, 'selections.0': { $exists: true } }).session(session)) {
      throw scheduleError('Assigned students have declared electives; unassign them before deleting these schedules', 'ELECTIVE_DECLARATION_REFERENCED');
    }
    return { deletedCount: (await ElectiveSchedule.deleteMany(cohort, { session })).deletedCount };
  }, { lockCurriculum: true });
}

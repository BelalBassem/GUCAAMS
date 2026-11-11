import ElectiveSchedule from '../models/electiveScheduleModel.js';
import { validateElectiveSchedules, flattenElectiveSchedule } from '../config/electiveTimetable.js';
import { electiveTermCount } from '../config/electiveProgress.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import User, { STUDENT_ROLES } from '../models/userModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import { assertNoDraftTemplateReferences } from '../config/advisingSeats.js';
import Room from '../models/roomModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { TEACHING_SLOTS } from '../config/teachingTimetable.js';
import {
  DAY_FIELDS, CAPACITIES, NORMAL_CAPACITIES, HOUR_FIELDS, balancedSizes, emptyDays, eligibleOffering,
  validateTimetables, combineDays, idOf, sameCohort, scheduleError,
} from '../config/generatedTimetable.js';
import { placeWithDaysOff, dayOffSummary, validateSharedDaysOff, daysOff, reservedCoreDaysOff } from '../config/generatedDaysOff.js';

const plain = (document) => document.toObject ? document.toObject() : document;
export const termState = async (termId, session) => ({
  lectures: (await Lecture.find({ academicTerm: termId }).session(session)).map(plain),
  tutorials: (await Tutorial.find({ academicTerm: termId }).session(session)).map(plain),
  offerings: (await CourseOffering.find({ term: termId }).populate('course').session(session)).map(plain),
  rooms: (await Room.find({}).session(session)).map(plain),
  electives: (await ElectiveSchedule.find({ academicTerm: termId }).session(session)).map(plain),
  majors: (await Major.find({}).session(session)).map(plain),
});

async function assertCohortEditable(cohort, state, session) {
  await assertNoDraftTemplateReferences(cohort.academicTerm, [...state.lectures, ...state.tutorials, ...state.electives]
    .filter((row) => sameCohort(row, cohort)).map((row) => row._id), session);
  if ([...state.lectures, ...state.tutorials, ...state.electives].some((entry) => sameCohort(entry, cohort) && entry.publicationStatus === 'published')
      || await StudentSchedule.exists({ academicTerm: cohort.academicTerm, major: cohort.major,
        semesterNumber: cohort.semesterNumber }).session(session)) {
    throw scheduleError('Published cohort schedules cannot be changed; unassign all students and delete the cohort to start over', 'SCHEDULE_PUBLISHED');
  }
}

async function availableCohort(cohort, session) {
  if (cohort.semesterNumber === 8) throw scheduleError('Semester 8 is reserved for the bachelor project', 'BACHELOR_SEMESTER', 400);
  const term = await AcademicTerm.findById(cohort.academicTerm).session(session);
  if (!term) throw scheduleError('Academic term not found', 'NOT_FOUND', 404);
  if (term.isArchived) throw scheduleError('A non-archived academic term is required');
  if (!term.isActive) throw scheduleError('Schedule changes require the active academic term', 'ACTIVE_TERM_REQUIRED');
  if (!await Major.exists({ _id: cohort.major }).session(session)) throw scheduleError('Major not found', 'NOT_FOUND', 404);
}

function withCombinedSchedule(template, lectures) {
  const parent = lectures.find((lecture) => sameCohort(lecture, template) && lecture.groupNumber === template.groupNumber);
  if (!parent) throw scheduleError('The parent lecture schedule is missing', 'LECTURES_REQUIRED');
  return { ...template, combinedSchedule: combineDays([parent, template]) };
}

export async function generateTemplates(kind, cohort) {
  const Model = kind === 'LECTURE' ? Lecture : Tutorial;
  await Model.init();
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    await availableCohort(cohort, session);
    const state = await termState(cohort.academicTerm, session);
    const current = (kind === 'LECTURE' ? state.lectures : state.tutorials).filter((template) => sameCohort(template, cohort));
    if (current.length) throw scheduleError('Templates already exist for this cohort; edit them instead of generating again', 'TEMPLATES_EXIST');
    await assertCohortEditable(cohort, state, session);
    const offerings = state.offerings.filter((offering) => eligibleOffering(offering, cohort));
    if (!offerings.length && cohort.semesterNumber < 9) throw scheduleError('No published offerings match this major and semester');
    const documents = [];
    let studentCount;
    let groupCount;
    let subgroupCount = 0;
    if (kind === 'LECTURE') {
      studentCount = await User.countDocuments({ role: { $in: STUDENT_ROLES }, isActive: true, major: cohort.major,
        currentSemester: cohort.semesterNumber }).session(session);
      if (!studentCount) throw scheduleError('No active students match this major and semester');
      const sizes = balancedSizes(studentCount, NORMAL_CAPACITIES.LECTURE);
      groupCount = sizes.length;
      sizes.forEach((plannedStudentCount, index) => documents.push({ ...cohort, groupNumber: index + 1, plannedStudentCount, ...emptyDays() }));
    } else {
      const parents = state.lectures.filter((template) => sameCohort(template, cohort)).sort((a, b) => a.groupNumber - b.groupNumber);
      if (!parents.length) throw scheduleError('Generate lecture templates for this cohort first', 'LECTURES_REQUIRED');
      const components = ['TUTORIAL', 'LAB'].filter((component) => offerings.some((offering) => offering.course[HOUR_FIELDS[component]] > 0));
      if (!components.length && cohort.semesterNumber < 9) throw scheduleError('Eligible courses have no tutorial or lab sessions');
      studentCount = parents.reduce((sum, template) => sum + template.plannedStudentCount, 0);
      groupCount = parents.length;
      for (const parent of parents) {
        const sizes = balancedSizes(parent.plannedStudentCount, Math.min(NORMAL_CAPACITIES.TUTORIAL, NORMAL_CAPACITIES.LAB));
        subgroupCount += sizes.length;
        sizes.forEach((plannedStudentCount, index) => {
          documents.push({ ...cohort, groupNumber: parent.groupNumber,
            tutorialNumber: index + 1, plannedStudentCount, ...emptyDays() });
        });
      }
    }
    const existing = [...state.lectures, ...state.tutorials];
    const reserveSlots = electiveTermCount(state.majors.find((row) => idOf(row) === idOf(cohort.major)), cohort.semesterNumber) * 2;
    const generation = offerings.length ? placeWithDaysOff(kind, documents, offerings, state.rooms, existing, { reserveSlots,
      existingMeetings: state.electives.flatMap((row) => flattenElectiveSchedule(row, state.offerings)) }) : { targetDaysOff: 0 };
    validateTimetables([...existing, ...documents], state.offerings, state.rooms);
    validateElectiveSchedules(state.electives, [...existing, ...documents], state.offerings, state.rooms, state.majors);
    const models = documents.map((document) => new Model({ ...document, offeringIds: offerings.map((offering) => offering._id) }));
    for (const document of models) await document.validate();
    // All scheduling/validation precedes writes, and the term lock prevents races.
    for (const document of models) await document.save({ session });
    const templates = models.map(plain).map((template) => kind === 'LECTURE' ? template : withCombinedSchedule(template, state.lectures));
    const summary = kind === 'LECTURE' ? dayOffSummary(documents, [])
      : dayOffSummary(state.lectures.filter((row) => sameCohort(row, cohort)), documents);
    if (kind === 'LECTURE' && generation.targetDaysOff < 2) summary.warnings.push(`Lecture placement reserves ${generation.targetDaysOff} teaching day(s) off for the final schedules.`);
    return { templates, studentCount, groupCount, subgroupCount, dayOffSummary: summary, warnings: summary.warnings,
      capacities: CAPACITIES, normalCapacities: NORMAL_CAPACITIES, slots: TEACHING_SLOTS };
  }, { lockCurriculum: true });
}

export async function editTemplate(kind, id, changes) {
  const Model = kind === 'LECTURE' ? Lecture : Tutorial;
  const initial = await Model.findById(id).select('academicTerm');
  if (!initial) throw scheduleError('Template not found', 'NOT_FOUND', 404);
  return withOfferingTermTransaction(initial.academicTerm, async (session) => {
    const document = await Model.findById(id).session(session);
    if (!document) throw scheduleError('Template not found', 'NOT_FOUND', 404);
    await availableCohort(document, session);
    const state = await termState(document.academicTerm, session);
    await assertCohortEditable(document, state, session);
    document.set(changes);
    await document.validate();
    const templates = [...state.lectures, ...state.tutorials].filter((template) => idOf(template) !== idOf(document));
    validateTimetables([...templates, plain(document)], state.offerings, state.rooms);
    validateElectiveSchedules(state.electives, [...templates, plain(document)], state.offerings, state.rooms, state.majors);
    const cohortLectures = [...templates, plain(document)].filter((row) => row.tutorialNumber == null && sameCohort(row, document));
    const cohortTutorials = [...templates, plain(document)].filter((row) => row.tutorialNumber != null && sameCohort(row, document));
    if (cohortLectures.some((row) => row.generationPolicy) || cohortTutorials.some((row) => row.generationPolicy)) {
      validateSharedDaysOff(cohortLectures, cohortTutorials);
      if (kind === 'LECTURE' && !cohortTutorials.length && document.generationPolicy) {
        const free = daysOff([plain(document)]);
        if (free.length < document.generationPolicy.targetDaysOff) throw scheduleError('Lecture meetings leave too few days off for the final schedule target', 'DAYS_OFF_CONFLICT');
        if (document.generationPolicy.offDays.some((day) => !free.includes(day))) document.generationPolicy.offDays = free.slice(0, document.generationPolicy.targetDaysOff);
      }
      if (kind !== 'LECTURE' && document.generationPolicy) document.generationPolicy.offDays = reservedCoreDaysOff(plain(document), [
        ...cohortLectures, ...cohortTutorials,
      ]);
    }
    await document.save({ session });
    const template = plain(document);
    return kind === 'LECTURE' ? { template } : { template, combinedSchedule: withCombinedSchedule(template, state.lectures).combinedSchedule };
  }, { lockCurriculum: true });
}

export async function listTemplates(kind, filter) {
  const Model = kind === 'LECTURE' ? Lecture : Tutorial;
  let templates = (await Model.find(filter).sort({ groupNumber: 1, tutorialNumber: 1 })).map(plain);
  if (kind !== 'LECTURE' && templates.length) {
    const lectures = (await Lecture.find(filter)).map(plain);
    templates = templates.map((template) => withCombinedSchedule(template, lectures));
  }
  const lectures = kind === 'LECTURE' ? templates : (await Lecture.find(filter)).map(plain);
  const tutorials = kind === 'LECTURE' ? (await Tutorial.find(filter)).map(plain) : templates;
  return { templates, dayOffSummary: dayOffSummary(lectures, tutorials),
    capacities: CAPACITIES, normalCapacities: NORMAL_CAPACITIES, slots: TEACHING_SLOTS };
}

export async function getTemplate(kind, id) {
  const Model = kind === 'LECTURE' ? Lecture : Tutorial;
  const document = await Model.findById(id);
  if (!document) throw scheduleError('Template not found', 'NOT_FOUND', 404);
  const template = plain(document);
  const filter = { academicTerm: document.academicTerm, major: document.major,
    semesterNumber: document.semesterNumber, groupNumber: document.groupNumber };
  const combinedSchedule = kind === 'LECTURE' ? combineDays([template])
    : withCombinedSchedule(template, (await Lecture.find(filter)).map(plain)).combinedSchedule;
  return { template, combinedSchedule, capacities: CAPACITIES, normalCapacities: NORMAL_CAPACITIES, slots: TEACHING_SLOTS };
}

export async function deleteCohortTemplates(cohort) {
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    await availableCohort(cohort, session);
    const state = await termState(cohort.academicTerm, session);
    await assertNoDraftTemplateReferences(cohort.academicTerm, [...state.lectures, ...state.tutorials, ...state.electives]
      .filter((row) => sameCohort(row, cohort)).map((row) => row._id), session);
    if (await StudentSchedule.exists(cohort).session(session)) {
      throw scheduleError('Student schedules reference this cohort; its templates cannot be deleted', 'STUDENT_SCHEDULE_REFERENCED');
    }
    const electives = await ElectiveSchedule.deleteMany(cohort, { session });
    const tutorials = await Tutorial.deleteMany(cohort, { session });
    const lectures = await Lecture.deleteMany(cohort, { session });
    return { deletedLectureTemplates: lectures.deletedCount, deletedTutorialTemplates: tutorials.deletedCount, deletedElectiveSchedules: electives.deletedCount };
  }, { lockCurriculum: true });
}

export { DAY_FIELDS };

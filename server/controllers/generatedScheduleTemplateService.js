import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import User, { STUDENT_ROLES } from '../models/userModel.js';
import Room from '../models/roomModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { TEACHING_SLOTS } from '../config/teachingTimetable.js';
import {
  DAY_FIELDS, CAPACITIES, HOUR_FIELDS, balancedSizes, emptyDays, eligibleOffering,
  placeMeetings, validateTimetables, combineDays, idOf, scheduleError,
} from '../config/generatedTimetable.js';

const plain = (document) => document.toObject ? document.toObject() : document;
const sameCohort = (template, cohort) => idOf(template.academicTerm) === idOf(cohort.academicTerm)
  && idOf(template.major) === idOf(cohort.major) && template.semesterNumber === cohort.semesterNumber;
const termState = async (termId, session) => ({
  lectures: (await Lecture.find({ academicTerm: termId }).session(session)).map(plain),
  tutorials: (await Tutorial.find({ academicTerm: termId }).session(session)).map(plain),
  offerings: (await CourseOffering.find({ term: termId }).populate('course').session(session)).map(plain),
  rooms: (await Room.find({}).session(session)).map(plain),
});

async function availableCohort(cohort, session) {
  const term = await AcademicTerm.findById(cohort.academicTerm).session(session);
  if (!term) throw scheduleError('Academic term not found', 'NOT_FOUND', 404);
  if (term.isArchived) throw scheduleError('A non-archived academic term is required');
  if (!await Major.exists({ _id: cohort.major }).session(session)) throw scheduleError('Major not found', 'NOT_FOUND', 404);
}

export async function generateTemplates(kind, cohort) {
  const Model = kind === 'LECTURE' ? Lecture : Tutorial;
  await Model.init();
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    await availableCohort(cohort, session);
    const state = await termState(cohort.academicTerm, session);
    const current = (kind === 'LECTURE' ? state.lectures : state.tutorials).filter((template) => sameCohort(template, cohort));
    if (current.length) throw scheduleError('Templates already exist for this cohort; edit them instead of generating again', 'TEMPLATES_EXIST');
    const offerings = state.offerings.filter((offering) => eligibleOffering(offering, cohort));
    if (!offerings.length) throw scheduleError('No published offerings match this major and semester');
    const documents = [];
    let studentCount;
    let groupCount;
    let subgroupCount = 0;
    if (kind === 'LECTURE') {
      studentCount = await User.countDocuments({ role: { $in: STUDENT_ROLES }, isActive: true, major: cohort.major,
        currentSemester: cohort.semesterNumber }).session(session);
      if (!studentCount) throw scheduleError('No active students match this major and semester');
      const sizes = balancedSizes(studentCount, CAPACITIES.LECTURE);
      groupCount = sizes.length;
      sizes.forEach((plannedStudentCount, index) => documents.push({ ...cohort, groupNumber: index + 1, plannedStudentCount, ...emptyDays() }));
    } else {
      const parents = state.lectures.filter((template) => sameCohort(template, cohort)).sort((a, b) => a.groupNumber - b.groupNumber);
      if (!parents.length) throw scheduleError('Generate lecture templates for this cohort first', 'LECTURES_REQUIRED');
      const components = ['TUTORIAL', 'LAB'].filter((component) => offerings.some((offering) => offering.course[HOUR_FIELDS[component]] > 0));
      if (!components.length) throw scheduleError('Eligible courses have no tutorial or lab sessions');
      studentCount = parents.reduce((sum, template) => sum + template.plannedStudentCount, 0);
      groupCount = parents.length;
      for (const parent of parents) {
        const sizes = balancedSizes(parent.plannedStudentCount, CAPACITIES.TUTORIAL);
        subgroupCount += sizes.length;
        sizes.forEach((plannedStudentCount, index) => {
          for (const componentType of components) documents.push({ ...cohort, groupNumber: parent.groupNumber,
            tutorialNumber: index + 1, componentType, plannedStudentCount, ...emptyDays() });
        });
      }
    }
    const existing = [...state.lectures, ...state.tutorials];
    placeMeetings(documents, offerings, state.rooms, existing);
    validateTimetables([...existing, ...documents], state.offerings, state.rooms);
    const models = documents.map((document) => new Model({ ...document, offeringIds: offerings.map((offering) => offering._id) }));
    for (const document of models) await document.validate();
    // All scheduling/validation precedes writes, and the term lock prevents races.
    for (const document of models) await document.save({ session });
    return { templates: models.map(plain), studentCount, groupCount, subgroupCount,
      capacities: CAPACITIES, slots: TEACHING_SLOTS };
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
    document.set(changes);
    await document.validate();
    const templates = [...state.lectures, ...state.tutorials].filter((template) => idOf(template) !== idOf(document));
    validateTimetables([...templates, plain(document)], state.offerings, state.rooms);
    await document.save({ session });
    return { template: plain(document) };
  }, { lockCurriculum: true });
}

export async function listTemplates(kind, filter) {
  const Model = kind === 'LECTURE' ? Lecture : Tutorial;
  return { templates: await Model.find(filter).sort({ groupNumber: 1, tutorialNumber: 1, componentType: 1 }),
    capacities: CAPACITIES, slots: TEACHING_SLOTS };
}

export async function getTemplate(kind, id) {
  const Model = kind === 'LECTURE' ? Lecture : Tutorial;
  const document = await Model.findById(id);
  if (!document) throw scheduleError('Template not found', 'NOT_FOUND', 404);
  const template = plain(document);
  const filter = { academicTerm: document.academicTerm, major: document.major,
    semesterNumber: document.semesterNumber, groupNumber: document.groupNumber };
  const components = kind === 'LECTURE' ? [template] : [
    ...(await Lecture.find(filter)).map(plain),
    ...(await Tutorial.find({ ...filter, tutorialNumber: document.tutorialNumber })).map(plain),
  ];
  return { template, combinedSchedule: combineDays(components), capacities: CAPACITIES, slots: TEACHING_SLOTS };
}

export { DAY_FIELDS };

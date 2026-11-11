import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import { selectionsFitSchedule, validateElectiveSchedules, sameTutorial } from '../config/electiveTimetable.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import Major from '../models/majorModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { CAPACITIES, NORMAL_CAPACITIES, idOf, sameCohort, scheduleError, validateTimetables } from '../config/generatedTimetable.js';
import { termState } from './generatedScheduleTemplateService.js';
import { lockStudentsForAcademicRecords } from './academicRecordWriteService.js';
import { readStandingContext, recalculateLockedStudentStanding } from './studentStandingService.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import { readSeatState, capacityIssues } from '../config/advisingSeats.js';

const plain = (document) => document.toObject ? document.toObject() : document;
const subgroupCapacity = Math.min(NORMAL_CAPACITIES.TUTORIAL, NORMAL_CAPACITIES.LAB);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const assignmentOrder = (a, b) => a.groupNumber - b.groupNumber || a.tutorialNumber - b.tutorialNumber
  || compare(idOf(a.student), idOf(b.student));

function groupByStudent(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const key = idOf(row.student);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return grouped;
}

async function requireCohort(cohort, session, { history = false } = {}) {
  if (!history && cohort.semesterNumber === 8) throw scheduleError('Semester 8 is reserved for the bachelor project', 'BACHELOR_SEMESTER', 400);
  const term = await AcademicTerm.findById(cohort.academicTerm).session(session);
  if (!term) throw scheduleError('Academic term not found', 'NOT_FOUND', 404);
  if (!history && term.isArchived) throw scheduleError('A non-archived academic term is required', 'ARCHIVED_TERM');
  if (!await Major.exists({ _id: cohort.major }).session(session)) throw scheduleError('Major not found', 'NOT_FOUND', 404);
}

function groupAvailability(lectures, tutorials, assignments) {
  if (!lectures.length) throw scheduleError('Generate lecture templates for this cohort first', 'LECTURES_REQUIRED');
  if (!tutorials.length) throw scheduleError('Generate tutorial templates for this cohort first', 'TUTORIALS_REQUIRED');
  const groups = new Map(lectures.map((template) => [template.groupNumber, { number: template.groupNumber, count: 0, subgroups: new Map() }]));
  for (const template of tutorials) {
    const group = groups.get(template.groupNumber);
    if (!group || group.subgroups.has(template.tutorialNumber)) throw scheduleError('Invalid tutorial template hierarchy', 'INVALID_TEMPLATE_COHORT');
    group.subgroups.set(template.tutorialNumber, { number: template.tutorialNumber, count: 0 });
  }
  for (const template of lectures) {
    const children = tutorials.filter((entry) => entry.groupNumber === template.groupNumber);
    if (!children.length || children.reduce((sum, entry) => sum + entry.plannedStudentCount, 0) !== template.plannedStudentCount) {
      throw scheduleError('Every lecture group requires its complete tutorial subdivision', 'TUTORIALS_REQUIRED');
    }
  }
  for (const assignment of assignments) {
    const group = groups.get(assignment.groupNumber);
    const subgroup = group?.subgroups.get(assignment.tutorialNumber);
    if (!subgroup) throw scheduleError('An existing assignment references a missing group or tutorial', 'INVALID_ASSIGNMENT');
    group.count += 1;
    subgroup.count += 1;
    if (group.count > NORMAL_CAPACITIES.LECTURE || subgroup.count > subgroupCapacity) {
      throw scheduleError('Existing assignments exceed the 80% capacity limit', 'NORMAL_CAPACITY_EXCEEDED');
    }
  }
  return [...groups.values()];
}

// Publication is retained after deleting assignments. The update also handles
// legacy templates whose status field has not yet been stored.
async function publishTemplates(cohort, lectures, tutorials, session) {
  for (const [Model, templates] of [[Lecture, lectures], [Tutorial, tutorials]]) {
    const unpublished = templates.filter((entry) => entry.publicationStatus !== 'published');
    if (!unpublished.length) continue;
    const result = await Model.updateMany({ ...cohort, publicationStatus: { $ne: 'published' } },
      { $set: { publicationStatus: 'published' }, $inc: { __v: 1 } }, { session, runValidators: true });
    if (result.matchedCount !== unpublished.length) throw scheduleError('Templates changed; reload and try again', 'SCHEDULE_CHANGED');
  }
}

export async function assignCohort(cohort) {
  await StudentSchedule.init();
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    await requireCohort(cohort, session);
    const state = await termState(cohort.academicTerm, session);
    const lectures = state.lectures.filter((entry) => sameCohort(entry, cohort));
    const tutorials = state.tutorials.filter((entry) => sameCohort(entry, cohort));
    const schedules = (await StudentSchedule.find({ academicTerm: cohort.academicTerm }).session(session)).map(plain);
    const current = schedules.filter((entry) => sameCohort(entry, cohort));
    const groups = groupAvailability(lectures, tutorials, current);
    // Publishing requires complete, valid grids and current offering/staff/room references.
    validateTimetables([...state.lectures, ...state.tutorials], state.offerings, state.rooms);
    validateElectiveSchedules(state.electives, [...state.lectures, ...state.tutorials], state.offerings, state.rooms, state.majors);
    const declarations = await ElectiveDeclaration.find({ academicTerm: cohort.academicTerm }).session(session).lean();
    const candidates = await User.find({ role: 'normal_student', isActive: true, major: cohort.major,
      currentSemester: cohort.semesterNumber }).select('_id studentId').session(session);
    const lockedStudents = await lockStudentsForAcademicRecords(candidates.map((student) => student._id), session);
    // Reuse one locked snapshot instead of reloading the entire catalogue and
    // calendar for every student. Each calculation receives only its own history.
    const context = lockedStudents.length ? await readStandingContext(lockedStudents.map((student) => student._id), session) : null;
    const records = groupByStudent(context?.records ?? []);
    const approvals = groupByStudent(context?.approvals ?? []);
    const knownMajorIds = new Set((context?.majors ?? []).map(idOf));
    const asOf = new Date();
    const students = [];
    for (const locked of lockedStudents) {
      const standing = await recalculateLockedStudentStanding(locked, session, { trigger: 'SCHEDULE_ASSIGNMENT', asOf, knownMajorIds,
        context: { ...context, records: records.get(idOf(locked)) ?? [], approvals: approvals.get(idOf(locked)) ?? [] } });
      if (standing.standingConfigurationIssues.length) throw scheduleError('Configure academic history and makeup deadlines before assignment', 'STANDING_CONFIGURATION_REQUIRED');
      if (standing.role === 'normal_student') students.push(locked);
    }
    students.sort((a, b) => compare(String(a.studentId ?? ''), String(b.studentId ?? '')) || compare(idOf(a), idOf(b)));
    const byStudent = new Map(schedules.map((entry) => [idOf(entry.student), entry]));
    const documents = [];
    const advisingSeats = await DraftSchedule.exists({ academicTerm: cohort.academicTerm, 'selectedMeetings.0': { $exists: true } }).session(session)
      ? await readSeatState(cohort.academicTerm, session) : null;
    let unchangedCount = 0;
    for (const student of students) {
      const existing = byStudent.get(idOf(student));
      if (existing) {
        if (!sameCohort(existing, cohort)) throw scheduleError('A normal student already has an assignment in another cohort for this term', 'STUDENT_ALREADY_ASSIGNED');
        unchangedCount += 1;
        continue;
      }
      const selections = declarations.find((row) => idOf(row.student) === idOf(student))?.selections ?? [];
      const compatible = (groupNumber, tutorialNumber) => selectionsFitSchedule(selections, state.electives.find((row) => sameTutorial(row, { ...cohort, groupNumber, tutorialNumber })))
        && (!advisingSeats || !capacityIssues(advisingSeats, { assignments: [...schedules, ...documents.map(plain),
          { ...cohort, student: student._id, groupNumber, tutorialNumber }] }).length);
      const group = groups.filter((entry) => entry.count < NORMAL_CAPACITIES.LECTURE
        && [...entry.subgroups.values()].some((child) => child.count < subgroupCapacity && compatible(entry.number, child.number)))
        .sort((a, b) => a.count - b.count || a.number - b.number)[0];
      if (!group) throw scheduleError(selections.length ? 'No available group supports the student’s declared electives' : 'Not enough seats within the 80% limit; unassign and regenerate enough cohort templates', selections.length ? 'ELECTIVE_ASSIGNMENT_INCOMPATIBLE' : 'NORMAL_CAPACITY_EXCEEDED');
      const subgroup = [...group.subgroups.values()].filter((entry) => entry.count < subgroupCapacity && compatible(group.number, entry.number))
        .sort((a, b) => a.count - b.count || a.number - b.number)[0];
      documents.push(new StudentSchedule({ ...cohort, student: student._id, groupNumber: group.number, tutorialNumber: subgroup.number }));
      group.count += 1;
      subgroup.count += 1;
    }
    for (const document of documents) await document.validate();
    if (documents.length) await StudentSchedule.insertMany(documents, { session, ordered: true });
    if (current.length + documents.length) await publishTemplates(cohort, lectures, tutorials, session);
    const assignments = [...current, ...documents.map(plain)].sort(assignmentOrder);
    return { assignments, studentCount: students.length, assignedCount: documents.length, unchangedCount,
      totalAssignedCount: assignments.length,
      publicationStatus: assignments.length || [...lectures, ...tutorials].some((entry) => entry.publicationStatus === 'published') ? 'published' : 'draft',
      capacities: CAPACITIES, normalCapacities: NORMAL_CAPACITIES };
  }, { lockCurriculum: true });
}

export async function listCohortAssignments(cohort) {
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    await requireCohort(cohort, session, { history: true });
    const assignments = (await StudentSchedule.find(cohort)
      .populate('student', 'fullName email studentId role isActive').session(session)).map(plain).sort(assignmentOrder);
    const templates = [...await Lecture.find(cohort).session(session), ...await Tutorial.find(cohort).session(session)];
    return { assignments, assignedCount: assignments.length,
      publicationStatus: assignments.length || templates.some((entry) => entry.publicationStatus === 'published') ? 'published' : 'draft',
      capacities: CAPACITIES, normalCapacities: NORMAL_CAPACITIES };
  });
}

export async function unassignCohort(cohort, studentId) {
  return withOfferingTermTransaction(cohort.academicTerm, async (session) => {
    await requireCohort(cohort, session);
    // Seal legacy assignment references before removing the last evidence of publication.
    if (await StudentSchedule.exists(cohort).session(session)) {
      await publishTemplates(cohort, await Lecture.find(cohort).session(session), await Tutorial.find(cohort).session(session), session);
    }
    const { deletedCount } = await StudentSchedule.deleteMany({ ...cohort, ...(studentId ? { student: studentId } : {}) }, { session });
    return { deletedCount };
  }, { lockCurriculum: true });
}

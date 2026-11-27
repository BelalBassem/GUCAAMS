import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import { flattenElectiveSchedule } from '../config/electiveTimetable.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import LectureTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialTemplate from '../models/tutorialScheduleTemplateModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';
import Major from '../models/majorModel.js';
import { flattenTemplate, idOf } from '../config/generatedTimetable.js';
import { TEACHING_SLOTS } from '../config/teachingTimetable.js';
import { slotIdFor } from '../config/advisingSeats.js';

export const readError = (status, message) => { throw Object.assign(new Error(message), { status }); };
export const scheduleSlots = TEACHING_SLOTS.map(({ slot, startTime, endTime }) => ({ slot, start: startTime, end: endTime }));

// Flatten each template independently: combining different subgroups would overwrite
// simultaneous meetings. String IDs also prevent one course appearing per component.
export function serializeTemplateSessions(templates, offerings, rooms = [], majors = [], { offeringId = null, meetings: suppliedMeetings = null } = {}) {
  const offeringById = new Map(offerings.map((row) => [idOf(row), row]));
  const roomById = new Map(rooms.map((row) => [idOf(row), row]));
  const majorById = new Map(majors.map((row) => [idOf(row), row]));
  const templateById = new Map(templates.map((row) => [idOf(row), row]));
  return (suppliedMeetings ?? templates.flatMap(flattenTemplate)).filter((meeting) => !offeringId || idOf(meeting.courseOffering) === idOf(offeringId)).map((meeting) => {
    const offering = offeringById.get(idOf(meeting.courseOffering));
    if (!offering?.course) readError(409, 'A scheduled course offering is missing; contact the coordinator');
    const room = roomById.get(idOf(meeting.room));
    const times = TEACHING_SLOTS.find((entry) => entry.slot === meeting.slot);
    const template = templateById.get(meeting.source);
    const kind = meeting.blockNumber != null ? 'ELECTIVE' : template?.tutorialNumber == null ? 'LECTURE' : 'TUTORIAL';
    const subgroup = meeting.componentType === 'LECTURE' && meeting.audience !== 'TUTORIAL' ? null : meeting.tutorialNumber ?? null;
    return {
      id: `${meeting.source}:${meeting.day}:${meeting.slot}:${meeting.weekPattern}:${idOf(meeting.courseOffering)}`,
      slotId: slotIdFor(kind, meeting),
      sourceTemplateId: meeting.source,
      electiveBlock: meeting.blockNumber ?? null,
      courseId: idOf(offering.course), courseOfferingId: idOf(offering),
      courseCode: offering.course.code, courseName: offering.course.name,
      creditHours: offering.course.lectureHours + offering.course.tutorialHours + offering.course.labHours,
      courseType: offering.course.courseType,
      type: meeting.componentType, day: meeting.day, slot: meeting.slot, weekPattern: meeting.weekPattern,
      startTime: times.startTime, endTime: times.endTime,
      room: room ? { _id: idOf(room), roomLocation: room.roomLocation } : null,
      instructors: meeting.instructor ? [meeting.instructor] : [],
      majorId: meeting.major, majorName: majorById.get(meeting.major)?.name ?? null,
      semesterNumber: meeting.semesterNumber, groupNumber: meeting.groupNumber,
      tutorialNumber: subgroup, labNumber: meeting.componentType === 'LAB' ? subgroup : null,
      publicationStatus: template?.publicationStatus ?? 'draft',
    };
  });
}

export async function readTemplateSessions(templates, { offeringId = null, selections = null } = {}) {
  const core = templates.filter((row) => !row.blocks);
  const electives = templates.filter((row) => row.blocks);
  const coreEntries = core.flatMap(flattenTemplate);
  const options = electives.flatMap((row) => row.blocks.flatMap((block) => block.options));
  const offeringIds = [...new Set([...coreEntries.map((row) => idOf(row.courseOffering)), ...options.map((row) => idOf(row.courseOffering))])];
  const roomIds = [...new Set([...coreEntries.map((row) => idOf(row.room)), ...options.flatMap((row) => [idOf(row.lecture.room), idOf(row.tutorial.room)])])];
  const majorIds = [...new Set(templates.map((entry) => idOf(entry.major)))];
  const [offerings, rooms, majors] = await Promise.all([
    offeringIds.length ? CourseOffering.find({ _id: { $in: offeringIds } }).populate('course').lean() : [],
    roomIds.length ? Room.find({ _id: { $in: roomIds } }).lean() : [],
    majorIds.length ? Major.find({ _id: { $in: majorIds } }).select('name').lean() : [],
  ]);
  const meetings = [...coreEntries, ...electives.flatMap((row) => flattenElectiveSchedule(row, offerings))
    .filter((row) => selections === null || selections.some((choice) => choice.blockNumber === row.blockNumber
      && idOf(choice.courseOffering) === idOf(row.courseOffering)))];
  return serializeTemplateSessions(templates, offerings, rooms, majors, { offeringId, meetings });
}

export async function readPublishedOfferingSessions(termId, offeringId) {
  if (!offeringId || !await CourseOffering.exists({ _id: offeringId, term: termId, publicationStatus: 'published' })) return [];
  const filter = { academicTerm: termId, publicationStatus: 'published' };
  const [lectures, tutorials, electives] = await Promise.all([
    LectureTemplate.find(filter).lean(),
    TutorialTemplate.find(filter).lean(),
    ElectiveSchedule.find(filter).lean(),
  ]);
  return readTemplateSessions([...lectures, ...tutorials, ...electives], { offeringId });
}

export function coursesFromSessions(sessions) {
  const courses = new Map();
  for (const session of sessions) {
    const key = String(session.courseId);
    if (!courses.has(key)) courses.set(key, { courseId: key, code: session.courseCode,
      name: session.courseName, creditHours: session.creditHours, type: session.courseType, details: {} });
    const course = courses.get(key);
    (course.details[session.type] ??= []).push({ meetings: [session] });
  }
  return [...courses.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export function timetableFromSessions(sessions) {
  return coursesFromSessions(sessions).map((course) => ({ courseId: course.courseId,
    courseCode: course.code, courseName: course.name, creditHours: course.creditHours,
    courseType: course.type, slots: Object.values(course.details).flat() }));
}

export async function readAssignedSchedule(studentId, { term: suppliedTerm, allowUnassigned = false } = {}) {
  const term = suppliedTerm ?? await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).lean();
  if (!term) readError(404, 'No active academic term found');
  const assignment = await StudentSchedule.findOne({ student: studentId, academicTerm: term._id }).lean();
  if (!assignment && allowUnassigned) return null;
  if (!assignment) readError(404, 'No assigned schedule found for the current term');
  const cohort = { academicTerm: term._id, major: assignment.major, semesterNumber: assignment.semesterNumber, groupNumber: assignment.groupNumber };
  const [lecture, tutorial, elective, declaration] = await Promise.all([
    LectureTemplate.findOne(cohort).lean(),
    TutorialTemplate.findOne({ ...cohort, tutorialNumber: assignment.tutorialNumber }).lean(),
    ElectiveSchedule.findOne({ ...cohort, tutorialNumber: assignment.tutorialNumber, publicationStatus: 'published' }).lean(),
    ElectiveDeclaration.findOne({ student: studentId, academicTerm: term._id }).lean(),
  ]);
  if (!lecture || !tutorial) readError(409, 'The assigned schedule template is incomplete; contact the coordinator');
  if (declaration?.selections.length && (!elective || declaration.selections.some((row) => !elective.blocks.some((block) => block.blockNumber === row.blockNumber
    && block.options.some((option) => idOf(option.courseOffering) === idOf(row.courseOffering)))))) readError(409, 'The assigned elective schedule does not support your declaration; contact the coordinator');
  const sessions = await readTemplateSessions([lecture, tutorial, ...(elective ? [elective] : [])], { selections: declaration?.selections ?? [] });
  return { term, assignment, sessions, courses: coursesFromSessions(sessions) };
}

// Advising processing has no authoritative implementation yet. Retained generated
// assignments remain readable, but do not become processed through this adapter.
export const canExportSchedule = (student, assignment) => Boolean(assignment && student.role === 'normal_student');

export function studentScheduleResponse(student, schedule) {
  const { term, assignment, sessions } = schedule;
  return {
    student: { id: idOf(student), fullName: student.fullName, studentId: student.studentId,
      major: student.major, semester: student.currentSemester, studyGroupNumber: assignment.groupNumber,
      groupNumber: assignment.groupNumber, tutorialNumber: assignment.tutorialNumber },
    term: { id: idOf(term), name: term.name },
    status: student.role === 'normal_student' ? 'SCHEDULE_ASSIGNED' : 'NOT_STARTED',
    processed: false, exportable: canExportSchedule(student, assignment),
    updatedAt: assignment.updatedAt ?? null, slots: scheduleSlots,
    timetable: timetableFromSessions(sessions),
  };
}

export function eligibleSchedulePairs(assignment, ownSessions, lectures, tutorials, sessions, electives = []) {
  const ownCodes = new Set(ownSessions.map((entry) => entry.courseCode));
  const eligible = [];
  for (const tutorial of tutorials) {
    if (tutorial.publicationStatus !== 'published') continue;
    const lecture = lectures.find((entry) => entry.publicationStatus === 'published'
      && idOf(entry.major) === idOf(tutorial.major) && entry.semesterNumber === tutorial.semesterNumber
      && entry.groupNumber === tutorial.groupNumber);
    if (!lecture || (tutorial.groupNumber === assignment.groupNumber && tutorial.tutorialNumber === assignment.tutorialNumber)) continue;
    const elective = electives.find((row) => idOf(row.major) === idOf(tutorial.major) && row.semesterNumber === tutorial.semesterNumber
      && row.groupNumber === tutorial.groupNumber && row.tutorialNumber === tutorial.tutorialNumber);
    const sources = new Set([idOf(lecture), idOf(tutorial), ...(elective ? [idOf(elective)] : [])]);
    const pairSessions = sessions.filter((entry) => sources.has(entry.sourceTemplateId));
    const codes = new Set(pairSessions.map((entry) => entry.courseCode));
    if (codes.size !== ownCodes.size || ![...ownCodes].every((code) => codes.has(code))) continue;
    eligible.push({ id: idOf(tutorial), majorId: idOf(tutorial.major), semesterNumber: tutorial.semesterNumber,
      groupNumber: tutorial.groupNumber, studyGroupNumber: tutorial.groupNumber,
      tutorialNumber: tutorial.tutorialNumber, schedule: timetableFromSessions(pairSessions) });
  }
  return eligible.sort((a, b) => a.groupNumber - b.groupNumber || a.tutorialNumber - b.tutorialNumber);
}

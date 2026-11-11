import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import Joi from 'joi';
import CourseOffering from '../models/courseOfferingModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import LectureTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialTemplate from '../models/tutorialScheduleTemplateModel.js';
import { CAPACITIES, idOf } from '../config/generatedTimetable.js';
import { readError, readTemplateSessions, scheduleSlots } from './generatedScheduleReadService.js';
import { handleOfferingError } from './courseOfferingController.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import { slotIdFor } from '../config/advisingSeats.js';

export function addSessionCapacities(sessions, assignments, declarations = [], drafts = []) {
  const lectures = new Map(); const subgroups = new Map();
  for (const assignment of assignments) {
    const parent = `${idOf(assignment.major)}:${assignment.semesterNumber}:${assignment.groupNumber}`;
    for (const [map, key] of [[lectures, parent], [subgroups, `${parent}:${assignment.tutorialNumber}`]]) {
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(idOf(assignment.student));
    }
  }
  return sessions.map((session) => {
    const parent = `${session.majorId}:${session.semesterNumber}:${session.groupNumber}`;
    const students = session.electiveBlock != null ? new Set(assignments.filter((assignment) => idOf(assignment.major) === session.majorId
      && assignment.semesterNumber === session.semesterNumber && assignment.groupNumber === session.groupNumber && assignment.tutorialNumber === session.tutorialNumber
      && declarations.some((declaration) => idOf(declaration.student) === idOf(assignment.student)
        && declaration.selections.some((selection) => idOf(selection.courseOffering) === session.courseOfferingId))).map((assignment) => idOf(assignment.student)))
      : new Set((session.type === 'LECTURE' ? lectures.get(parent) : subgroups.get(`${parent}:${session.tutorialNumber}`)) ?? []);
    const slotId = slotIdFor(session.electiveBlock != null ? 'ELECTIVE' : session.type === 'LECTURE' ? 'LECTURE' : 'TUTORIAL', {
      source: session.sourceTemplateId, courseOffering: session.courseOfferingId, componentType: session.type,
      day: session.day, slot: session.slot, weekPattern: session.weekPattern, blockNumber: session.electiveBlock });
    for (const draft of drafts) if (draft.selectedMeetings?.some((reference) => reference.slotId === slotId)) students.add(idOf(draft.student));
    const assignedStudentCount = students.size;
    const maximumCapacity = CAPACITIES[session.type];
    return { ...session, maximumCapacity, assignedStudentCount, remainingCapacity: Math.max(0, maximumCapacity - assignedStudentCount) };
  });
}

export async function getCourseOfferingSchedule(req, res, next) {
  if (Joi.string().hex().length(24).required().validate(req.params.id).error) return res.status(400).json({ error: 'Invalid offering ID' });
  try {
    const offering = await CourseOffering.findById(req.params.id).lean();
    if (!offering) readError(404, 'Offering not found');
    const [term, lectures, tutorials, assignments, electives, declarations, drafts] = await Promise.all([
      AcademicTerm.findById(offering.term).lean(),
      LectureTemplate.find({ academicTerm: offering.term }).lean(),
      TutorialTemplate.find({ academicTerm: offering.term }).lean(),
      StudentSchedule.find({ academicTerm: offering.term }).lean(),
      ElectiveSchedule.find({ academicTerm: offering.term }).lean(),
      ElectiveDeclaration.find({ academicTerm: offering.term }).lean(),
      DraftSchedule.find({ academicTerm: offering.term }).select('student selectedMeetings').lean(),
    ]);
    if (!term) readError(409, 'The offering term is missing');
    const sessions = await readTemplateSessions([...lectures, ...tutorials, ...electives], { offeringId: offering._id });
    return res.json({ offeringId: idOf(offering), term: { id: idOf(term), name: term.name }, timezone: 'Africa/Cairo',
      slots: scheduleSlots, sessions: addSessionCapacities(sessions, assignments, declarations, drafts) });
  } catch (error) { return handleOfferingError(error, res, next); }
}

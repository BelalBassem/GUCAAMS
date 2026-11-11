import DraftSchedule from '../models/draftScheduleModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import Lecture from '../models/lectureScheduleTemplateModel.js';
import Tutorial from '../models/tutorialScheduleTemplateModel.js';
import Elective from '../models/electiveScheduleModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import Room from '../models/roomModel.js';
import { CAPACITIES, flattenTemplate, idOf, sameCohort, scheduleError } from './generatedTimetable.js';
import { flattenElectiveSchedule } from './electiveTimetable.js';

export const slotIdFor = (kind, meeting) => [kind, meeting.source, idOf(meeting.courseOffering),
  meeting.componentType, meeting.day, meeting.slot, meeting.weekPattern, meeting.blockNumber ?? 0].join(':');

// A reference names an actual source cell, never a client-supplied room or time.
export function templateMeetings({ lectures = [], tutorials = [], electives = [], offerings = [] }) {
  return [
    ...lectures.flatMap((source) => flattenTemplate(source).map((meeting) => ({ source, kind: 'LECTURE', meeting }))),
    ...tutorials.flatMap((source) => flattenTemplate(source).map((meeting) => ({ source, kind: 'TUTORIAL', meeting }))),
    ...electives.flatMap((source) => flattenElectiveSchedule(source, offerings).map((meeting) => ({ source, kind: 'ELECTIVE', meeting }))),
  ].map(({ source, kind, meeting }) => ({ ...meeting, academicTerm: source.academicTerm, slotId: slotIdFor(kind, meeting), sourceKind: kind,
    sourceTemplateId: idOf(source), publicationStatus: source.publicationStatus,
    capacity: CAPACITIES[meeting.componentType] }));
}

export async function readSeatState(termId, session = null) {
  // Sequential reads are required for a shared MongoDB transaction session.
  const lectures = await Lecture.find({ academicTerm: termId }).session(session).lean();
  const tutorials = await Tutorial.find({ academicTerm: termId }).session(session).lean();
  const electives = await Elective.find({ academicTerm: termId }).session(session).lean();
  const offerings = await CourseOffering.find({ term: termId }).populate('course').session(session).lean();
  const assignments = await StudentSchedule.find({ academicTerm: termId }).session(session).lean();
  const declarations = await ElectiveDeclaration.find({ academicTerm: termId }).session(session).lean();
  const drafts = await DraftSchedule.find({ academicTerm: termId }).session(session).lean();
  const state = { lectures, tutorials, electives, offerings, assignments, declarations, drafts };
  const meetings = templateMeetings(state);
  const rooms = meetings.length ? await Room.find({ _id: { $in: [...new Set(meetings.map((meeting) => idOf(meeting.room)))] } }).session(session).lean() : [];
  const roomById = new Map(rooms.map((room) => [idOf(room), room]));
  return { ...state, meetings: meetings.map((meeting) => ({ ...meeting,
    roomLocation: roomById.get(idOf(meeting.room))?.roomLocation ?? null,
    roomValid: roomById.get(idOf(meeting.room))?.roomType === meeting.componentType })) };
}

// Counts are derived from authoritative references, not a second mutable counter.
// All callers that change those references hold the shared term transaction lock.
export function seatOccupants(state, { assignments = state.assignments, declarations = state.declarations,
  drafts = state.drafts } = {}) {
  const occupied = new Map(state.meetings.map((meeting) => [meeting.slotId, new Set()]));
  for (const meeting of state.meetings) {
    const students = occupied.get(meeting.slotId);
    for (const assignment of assignments) {
      if (!sameCohort(assignment, meeting) || assignment.groupNumber !== meeting.groupNumber) continue;
      if (meeting.tutorialNumber != null && assignment.tutorialNumber !== meeting.tutorialNumber) continue;
      if (meeting.sourceKind === 'ELECTIVE' && !declarations.some((declaration) =>
        idOf(declaration.student) === idOf(assignment.student) && declaration.selections?.some((selection) =>
          selection.blockNumber === meeting.blockNumber && idOf(selection.courseOffering) === idOf(meeting.courseOffering)))) continue;
      students.add(idOf(assignment.student));
    }
  }
  for (const draft of drafts) for (const reference of draft.selectedMeetings ?? []) {
    occupied.get(reference.slotId)?.add(idOf(draft.student));
  }
  return occupied;
}

export function capacityIssues(state, changes = {}) {
  const occupants = seatOccupants(state, changes);
  return state.meetings.filter((meeting) => occupants.get(meeting.slotId).size > meeting.capacity)
    .map((meeting) => ({ code: 'CAPACITY_EXCEEDED', severity: 'ERROR', slotId: meeting.slotId,
      offeringId: idOf(meeting.courseOffering), message: 'The selected meeting exceeds its remaining capacity.' }));
}

export function assertSeatCapacity(state, changes = {}) {
  const issues = capacityIssues(state, changes);
  if (issues.length) throw Object.assign(scheduleError('A selected meeting has no remaining seat', 'CAPACITY_EXCEEDED'), { issues });
}

// Normal operations can skip the heavier projection when no advising seats exist.
// The read must still happen under the same term lock as their own writes.
export async function assertNormalSeatCapacity(termId, session) {
  const held = await DraftSchedule.exists({ academicTerm: termId, 'selectedMeetings.0': { $exists: true } }).session(session);
  if (held) assertSeatCapacity(await readSeatState(termId, session));
}

export async function assertNoDraftTemplateReferences(termId, sourceIds, session) {
  if (!sourceIds.length) return;
  const drafts = await DraftSchedule.find({ academicTerm: termId, 'selectedMeetings.0': { $exists: true } })
    .select('selectedMeetings').session(session).lean();
  const ids = new Set(sourceIds.map(idOf));
  if (drafts.some((draft) => draft.selectedMeetings.some(({ slotId }) => ids.has(slotId.split(':')[1])))) {
    throw scheduleError('An advising schedule holds seats in these templates', 'ADVISING_SCHEDULE_REFERENCED');
  }
}

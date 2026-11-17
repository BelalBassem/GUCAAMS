import DraftSchedule from '../models/draftScheduleModel.js';
import { readSeatState } from './advisingSeats.js';
import { idOf, HOUR_FIELDS } from './generatedTimetable.js';
import { normalizeDraft, serializeSelectedMeeting } from '../controllers/advisingScheduleService.js';
import { creditHours } from './graduationPlanning.js';

export const READY_FOR_STUDENT_REVIEW = 'READY_FOR_STUDENT_REVIEW';
export const PROCESSED = 'PROCESSED';
// The statuses whose courses the student may see (#31, #80, #81). A reopened schedule is DRAFT again.
const STUDENT_VISIBLE = [READY_FOR_STUDENT_REVIEW, PROCESSED];

// Shared by student timetable access and #40–42. Components can mix groups.
export const advisingScheduleReader = {
  async read(studentId, academicTermId, session = null, { includeDraft = false } = {}) {
    const saved = await DraftSchedule.findOne({ student: studentId, academicTerm: academicTermId }).session(session).lean();
    if (!saved) return null;
    const draft = normalizeDraft(saved);
    const result = { id: idOf(draft), status: draft.status, revision: draft.revision,
      semesterNumber: draft.semesterNumber, updatedAt: draft.updatedAt, courses: [] };
    if (!includeDraft && !STUDENT_VISIBLE.includes(draft.status)) return result;
    const state = await readSeatState(academicTermId, session);
    const ids = new Set([...(draft.mandatoryOfferingIds ?? []), ...(draft.nonMandatoryOfferingIds ?? []),
      ...draft.selectedMeetings.map((row) => row.offeringId)].map(idOf));
    result.courses = state.offerings.filter((offering) => ids.has(idOf(offering)) && offering.course).map((offering) => {
      const meetings = draft.selectedMeetings.filter((row) => idOf(row.offeringId) === idOf(offering))
        .flatMap((reference) => state.meetings.filter((row) => row.slotId === reference.slotId).map(serializeSelectedMeeting));
      return { courseId: idOf(offering.course), offeringId: idOf(offering), code: offering.course.code, name: offering.course.name,
        type: offering.course.courseType, creditHours: creditHours(offering.course),
        components: Object.fromEntries(Object.entries(HOUR_FIELDS).filter(([, field]) => offering.course[field] > 0)
          .map(([type]) => [type, { slots: meetings.filter((row) => row.componentType === type) }])) };
    });
    return result;
  },
};

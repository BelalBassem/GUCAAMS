import mongoose from 'mongoose';
import DraftSchedule from '../models/draftScheduleModel.js';
import User from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import Preference from '../models/preferenceModel.js';
import { idOf, HOUR_FIELDS } from '../config/generatedTimetable.js';
import { meetingsOverlap, meetingTimes } from '../config/teachingTimetable.js';
import { readSeatState, seatOccupants, capacityIssues } from '../config/advisingSeats.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { courseEligibility, courseOptions, readAdvisingEligibility, creditSummary, isMandatory } from '../config/advisingEligibility.js';
import { creditHours } from '../config/graduationPlanning.js';
import { isElective } from '../config/electiveProgress.js';
import { readExtraFunding } from '../config/extraHours.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import MandatoryCourseRemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import { bachelorEligibility } from '../config/bachelorEligibility.js';
import { bachelorCourseIssue } from '../config/bachelorProject.js';
import { deriveTermDetails } from '../config/termDetails.js';

export const DRAFT = 'DRAFT';
export const READY_FOR_STUDENT_REVIEW = 'READY_FOR_STUDENT_REVIEW';
export const PROCESSED = 'PROCESSED';
export const advisingError = (status, code, message, details = {}) => Object.assign(new Error(message), { status, code, ...details });
export const normalizeDraft = (draft) => ({ ...draft, status: draft.status ?? DRAFT, revision: draft.revision ?? 0,
  selectedMeetings: draft.selectedMeetings ?? [] });
const selectedIds = (draft) => [...new Set([...(draft.mandatoryOfferingIds ?? []), ...(draft.nonMandatoryOfferingIds ?? []),
  ...(draft.selectedMeetings ?? []).map((row) => row.offeringId)].map(idOf))];

export async function readBuilderContext(draftId, actor, session = null) {
  const saved = await DraftSchedule.findById(draftId).session(session).lean();
  if (!saved) throw advisingError(404, 'DRAFT_NOT_FOUND', 'Draft schedule not found');
  const student = await User.findById(saved.student).session(session).lean();
  if (!student) throw advisingError(404, 'STUDENT_NOT_FOUND', 'Student not found');
  if (!['advisor', 'coordinator'].includes(actor.role)
    || (actor.role === 'advisor' && idOf(student.assignedAdvisor) !== idOf(actor))) {
    throw advisingError(403, 'NOT_ASSIGNED_ADVISOR', 'Only the currently assigned Advisor or a Coordinator can access this draft');
  }
  if (!student.isActive || student.role !== 'advising_student' || !mongoose.isObjectIdOrHexString(student.major)) {
    throw advisingError(409, 'INVALID_ADVISING_STUDENT', 'An active advising student with a major is required');
  }
  const term = await AcademicTerm.findById(saved.academicTerm).session(session).lean();
  if (!term || term.termStart == null || !Number.isFinite(new Date(term.termStart).getTime())) throw advisingError(409, 'INVALID_DRAFT_TERM', 'The draft academic term is unavailable');
  return { draft: normalizeDraft(saved), student, term };
}

export async function readBuilderState(context, session = null, { seats: sharedSeats } = {}) {
  const academic = await readAdvisingEligibility(context, session);
  const seats = sharedSeats ? await sharedSeats : await readSeatState(context.draft.academicTerm, session);
  const extraFunding = await readExtraFunding(context, session);
  return { academic, seats, extraFunding, options: courseOptions(context, academic, seats.offerings) };
}

export function serializeSelectedMeeting(meeting) {
  return { slotId: meeting.slotId, sourceTemplateId: meeting.sourceTemplateId, sourceKind: meeting.sourceKind,
    offeringId: idOf(meeting.courseOffering), componentType: meeting.componentType,
    day: meeting.day, slot: meeting.slot, weekPattern: meeting.weekPattern, ...meetingTimes(meeting),
    room: idOf(meeting.room), roomLocation: meeting.roomLocation ?? null,
    instructor: meeting.instructor ?? null, groupNumber: meeting.groupNumber,
    tutorialNumber: meeting.tutorialNumber ?? null, blockNumber: meeting.blockNumber ?? null };
}

export function validateBuilder(context, state) {
  const { draft, student, term } = context;
  const { academic, seats, options } = state;
  const credits = creditSummary(draft, student, seats.offerings, state.extraFunding);
  const issues = [];
  const add = (code, message, fields = {}, severity = 'ERROR') => issues.push({ code, severity, message, ...fields });
  if (credits.extra > 0 && credits.selected - credits.fundedSelected > credits.base) add('EXTRA_HOURS_COURSE_MISMATCH', 'Paid extra hours can fund only the courses named in their approved requests.');
  const ids = selectedIds(draft);
  const selected = seats.offerings.filter((offering) => ids.includes(idOf(offering)));
  const selectedCourses = new Set(selected.filter((offering) => offering.course).map((offering) => idOf(offering.course)));
  const selectedMeetings = [];
  const seen = new Set();
  const offeringLists = [...(draft.mandatoryOfferingIds ?? []), ...(draft.nonMandatoryOfferingIds ?? [])].map(idOf);
  if (new Set(offeringLists).size !== offeringLists.length) add('DUPLICATE_COURSE', 'A course offering may only appear once in the selected course lists.');
  if (!ids.length && !draft.bachelorProject) add('EMPTY_SCHEDULE', 'Select at least one course before sharing.');
  if (draft.bachelorProject) {
    const eligibility = bachelorEligibility(academic.courses, academic.records, context.student.major);
    if (!eligibility.eligible) add('BACHELOR_INELIGIBLE', eligibility.missing.join(' '));
    const courses = selected.flatMap(({ course }) => course ? [course] : []);
    const issue = bachelorCourseIssue(courses);
    if (issue) add('BACHELOR_COURSE_LIMIT', issue);
    for (const offering of selected) {
      if (offering.course && (state.extraFunding?.byOffering[idOf(offering)] ?? 0) < creditHours(offering.course)) {
        add('BACHELOR_COURSE_UNFUNDED', 'Each accompanying course needs activated extra hours for its full credit value.',
          { offeringId: idOf(offering) });
      }
    }
  }
  if (term.isArchived) add('DRAFT_TERM_ARCHIVED', 'The draft term is archived.');
  if (credits.allowed === null) add('CREDIT_ALLOWANCE_UNCONFIGURED', 'The credit allowance for semesters 1–2 is not configured.');
  else if (credits.selected > credits.allowed) add('CREDIT_LIMIT_EXCEEDED', 'The selected courses exceed the currently usable allowance.');
  for (const offeringId of ids) {
    const offering = selected.find((row) => idOf(row) === offeringId);
    if (!offering?.course) { add('OFFERING_UNAVAILABLE', 'The selected course offering is missing.', { offeringId }); continue; }
    const course = offering.course;
    const fields = { courseId: idOf(course), offeringId };
    if (offering.publicationStatus !== 'published' || idOf(offering.term) !== idOf(draft.academicTerm)) {
      add('OFFERING_UNPUBLISHED', 'The selected offering must be published for the draft term.', fields);
    }
    const eligibility = courseEligibility(course, context, academic);
    if (eligibility) add(eligibility, 'The selected course is no longer academically eligible.', fields);
    for (const corequisite of course.corequisites ?? []) if (!academic.passed.has(idOf(corequisite)) && !selectedCourses.has(idOf(corequisite))
      && !academic.approvals.some((approval) => idOf(approval.course) === idOf(course) && idOf(approval.prerequisite) === idOf(corequisite))) {
      add('COREQUISITE_UNMET', 'Select the required concurrent course or establish completion/exemption.', { ...fields, corequisiteId: idOf(corequisite) });
    }
    if (Object.values(HOUR_FIELDS).some((field) => !Number.isSafeInteger(course[field]) || course[field] < 0) || creditHours(course) <= 0) {
      add('INVALID_COURSE_HOURS', 'Course component hours must be valid positive-total integers.', fields);
      continue;
    }
    const meetings = [];
    for (const reference of draft.selectedMeetings.filter((row) => idOf(row.offeringId) === offeringId)) {
      if (seen.has(reference.slotId)) { add('DUPLICATE_SLOT', 'A meeting may only be selected once.', { ...fields, slotId: reference.slotId }); continue; }
      seen.add(reference.slotId);
      const meeting = seats.meetings.find((row) => row.slotId === reference.slotId && idOf(row.courseOffering) === offeringId);
      if (!meeting || meeting.publicationStatus !== 'published') {
        add('SLOT_UNAVAILABLE', 'A selected meeting is missing or unpublished.', { ...fields, slotId: reference.slotId }); continue;
      }
      if (!meeting.roomValid) add('SLOT_ROOM_UNAVAILABLE', 'A selected meeting needs an existing room of the correct type.', { ...fields, slotId: reference.slotId });
      meetings.push(meeting); selectedMeetings.push(meeting);
    }
    for (const [componentType, field] of Object.entries(HOUR_FIELDS)) {
      const components = meetings.filter((meeting) => meeting.componentType === componentType);
      const weekly = components.filter((meeting) => meeting.weekPattern === 'EVERY_WEEK').length;
      const alternating = components.length - weekly;
      const expectedWeekly = Math.floor(course[field] / 2); const expectedAlternating = course[field] % 2;
      if (weekly < expectedWeekly || alternating < expectedAlternating) add('MISSING_REQUIRED_SLOTS',
        `${course.code}: ${componentType} needs ${expectedWeekly} weekly and ${expectedAlternating} alternating meetings.`, { ...fields, componentType });
      if (weekly > expectedWeekly || alternating > expectedAlternating) add('EXCESS_COMPONENT_SLOTS',
        `${course.code}: too many ${componentType} meetings.`, { ...fields, componentType });
    }
  }
  for (let i = 0; i < selectedMeetings.length; i++) for (let j = i + 1; j < selectedMeetings.length; j++) {
    if (meetingsOverlap(selectedMeetings[i], selectedMeetings[j])) add('TIMETABLE_CLASH', 'Selected meetings overlap in a teaching week.',
      { slotId: selectedMeetings[i].slotId, conflictingSlotId: selectedMeetings[j].slotId });
  }
  const projectedDrafts = [...seats.drafts.filter((row) => idOf(row) !== idOf(draft)), draft];
  issues.push(...capacityIssues(seats, { drafts: projectedDrafts }).filter((issue) => seen.has(issue.slotId)));

  // Optional hours cannot manufacture a reason to omit a fitting mandatory course.
  const selectedMandatoryHours = selected.filter((row) => row.course && isMandatory(row.course, context, academic)
    && !academic.mandatoryExemptions.has(idOf(row.course)))
    .reduce((sum, row) => sum + creditHours(row.course), 0);
  const electiveSelections = selected.filter((row) => isElective(row.course));
  const overdueQuota = Math.min(academic.electiveProgress?.overdueCount ?? 0, academic.electiveLimit);
  const selectedMandatoryElectives = electiveSelections.slice().sort((a, b) => creditHours(a.course) - creditHours(b.course)).slice(0, overdueQuota);
  const mandatoryHours = selectedMandatoryHours + selectedMandatoryElectives.reduce((sum, row) => sum + creditHours(row.course), 0);
  const mandatoryIds = [...selected.filter((row) => row.course && isMandatory(row.course, context, academic)
    && !academic.mandatoryExemptions.has(idOf(row.course))), ...selectedMandatoryElectives].map(idOf);
  const paidFor = (offeringId) => credits.extra ? state.extraFunding?.byOffering[offeringId] ?? 0 : 0;
  const mandatoryRemaining = credits.base === null ? null : credits.base - mandatoryHours + mandatoryIds.reduce((sum, offeringId) => sum + paidFor(offeringId), 0);
  for (const course of options.mandatory.filter((row) => !draft.bachelorProject && !row.mandatoryExemptForTerm && !ids.includes(row.offeringId))) {
    const fits = mandatoryRemaining !== null && course.creditHours <= mandatoryRemaining + paidFor(course.offeringId) && mandatoryHours + course.creditHours <= 34;
    add(fits ? 'MISSING_MANDATORY_COURSE' : 'MANDATORY_OVER_ALLOWANCE', fits
      ? 'This mandatory course fits before optional courses; select it or obtain an approved exemption for this term.'
      : 'This mandatory course remains outstanding beyond the mandatory credit allowance.',
    { courseId: course.courseId, offeringId: course.offeringId }, fits ? 'ERROR' : 'WARNING');
  }
  if (draft.semesterNumber >= 9 && !draft.bachelorProject) {
    if (!academic.electiveProgress?.configured) add('ELECTIVE_REQUIREMENTS_UNCONFIGURED', 'Configure the major elective quotas.');
    for (const message of academic.electiveProgress?.configurationIssues ?? []) add('ELECTIVE_CALENDAR_UNCONFIGURED', message);
    if (electiveSelections.length > academic.electiveLimit) add('ELECTIVE_QUOTA_EXCEEDED', 'The elective selection exceeds the remaining requirement or term limit.');
    if (academic.electiveProgress?.overdueCount > academic.electiveLimit) add('MANDATORY_ELECTIVE_TERM_LIMIT',
      'Additional overdue elective obligations remain outstanding beyond this term’s selection limit.',
      { remainingQuota: academic.electiveProgress.overdueCount - academic.electiveLimit }, 'WARNING');
    const blocks = electiveSelections.map((row) => row.electiveBlock);
    if (blocks.some((block) => !Number.isSafeInteger(block) || block < 1) || new Set(blocks).size !== blocks.length) {
      add('ELECTIVE_BLOCK_CONFLICT', 'Choose at most one eligible elective per choice block.');
    }
    const uncovered = Math.max(0, overdueQuota - electiveSelections.length);
    if (uncovered && options.elective.some((row) => !ids.includes(row.offeringId) && !blocks.includes(row.blockNumber))) {
      const fits = options.elective.some((row) => !ids.includes(row.offeringId) && !blocks.includes(row.blockNumber)
        && mandatoryRemaining !== null && row.creditHours <= mandatoryRemaining + paidFor(row.offeringId) && mandatoryHours + row.creditHours <= 34);
      add(fits ? 'MISSING_MANDATORY_ELECTIVE' : 'MANDATORY_ELECTIVE_OVER_ALLOWANCE',
        'An overdue elective quota remains outstanding; any eligible substitute may fill it.', { remainingQuota: uncovered }, fits ? 'ERROR' : 'WARNING');
    }
  }
  return { valid: !issues.some((issue) => issue.severity === 'ERROR'), issues, creditHours: credits, revision: draft.revision };
}

export function builderResponse(context, state, validation = validateBuilder(context, state)) {
  const { draft } = context;
  const courses = selectedIds(draft).map((offeringId) => {
    const offering = state.seats.offerings.find((row) => idOf(row) === offeringId);
    const course = offering?.course;
    return { offeringId, courseId: course ? idOf(course) : null, code: course?.code ?? null, name: course?.name ?? null,
      creditHours: course ? creditHours(course) : null,
      mandatory: course ? isMandatory(course, context, state.academic) : false,
      mandatoryExemptForTerm: course ? state.academic.mandatoryExemptions.has(idOf(course)) : false,
      slots: draft.selectedMeetings.filter((row) => idOf(row.offeringId) === offeringId).map((reference) => {
        const meeting = state.seats.meetings.find((row) => row.slotId === reference.slotId);
        return meeting ? serializeSelectedMeeting(meeting) : { slotId: reference.slotId, unavailable: true };
      }) };
  });
  return { schedule: { ...draft, courses }, creditHours: validation.creditHours, validation };
}

export async function getBuilder(draftId, actor) {
  const context = await readBuilderContext(draftId, actor);
  const state = await readBuilderState(context);
  const preferences = await Preference.findOne({ student: context.draft.student, term: context.draft.academicTerm }).lean();
  return { ...builderResponse(context, state), preferences: preferences?.preferences ?? null };
}

export function availableSlots(context, state, offeringId) {
  const offering = state.seats.offerings.find((row) => idOf(row) === offeringId);
  if (!offering) throw advisingError(404, 'OFFERING_NOT_FOUND', 'Course offering not found in this draft term');
  if (state.academic.mandatoryExemptions.has(idOf(offering.course))) return { offeringId, eligible: false, slots: [] };
  const occupied = seatOccupants(state.seats);
  const current = new Set(context.draft.selectedMeetings.map((row) => row.slotId));
  const otherMeetings = state.seats.meetings.filter((row) => idOf(row.courseOffering) !== offeringId && current.has(row.slotId));
  const eligibility = courseEligibility(offering.course, context, state.academic);
  return { offeringId, eligible: !eligibility && offering.publicationStatus === 'published',
    slots: state.seats.meetings.filter((row) => idOf(row.courseOffering) === offeringId && row.publicationStatus === 'published'
      && offering.publicationStatus === 'published').map((meeting) => ({ ...serializeSelectedMeeting(meeting),
      capacity: meeting.capacity, remainingCapacity: Math.max(0, meeting.capacity - occupied.get(meeting.slotId).size),
      selected: current.has(meeting.slotId), clashes: otherMeetings.filter((other) => meetingsOverlap(meeting, other)).map((other) => other.slotId) })) };
}

function assertEditable(context) {
  if (context.term.isArchived) throw advisingError(409, 'DRAFT_TERM_ARCHIVED', 'The draft term is archived');
  if (![DRAFT, READY_FOR_STUDENT_REVIEW].includes(context.draft.status)) throw advisingError(409, 'SCHEDULE_NOT_EDITABLE', 'This schedule cannot be edited');
}
function assertRevision(draft, expected) {
  if (draft.revision !== expected) throw advisingError(409, 'SCHEDULE_CHANGED', 'The schedule changed; reload before saving');
}
export async function persistBuilderDraft(before, after, session) {
  const result = await DraftSchedule.updateOne({ _id: before._id,
    $or: [{ revision: before.revision }, ...(before.revision === 0 ? [{ revision: { $exists: false } }] : [])] },
  { $set: { mandatoryOfferingIds: after.mandatoryOfferingIds ?? [], nonMandatoryOfferingIds: after.nonMandatoryOfferingIds ?? [],
    selectedMeetings: after.selectedMeetings, status: after.status, revision: before.revision + 1,
    ...(after.bachelorProject === true ? { bachelorProject: true } : {}) } }, { runValidators: true, session });
  if (result.matchedCount !== 1) throw advisingError(409, 'SCHEDULE_CHANGED', 'The schedule changed; reload before saving');
  return normalizeDraft(await DraftSchedule.findById(before._id).session(session).lean());
}

async function editBuilder(draftId, actor, expectedRevision, edit) {
  const initial = await DraftSchedule.findById(draftId).select('academicTerm').lean();
  if (!initial) throw advisingError(404, 'DRAFT_NOT_FOUND', 'Draft schedule not found');
  return withOfferingTermTransaction(initial.academicTerm, async (session) => {
    const context = await readBuilderContext(draftId, actor, session);
    assertEditable(context); assertRevision(context.draft, expectedRevision);
    const state = await readBuilderState(context, session);
    return edit(context, state, session);
  }, { lockCurriculum: true });
}

export async function saveCourseSlots(draftId, actor, offeringId, slotIds, expectedRevision) {
  return editBuilder(draftId, actor, expectedRevision, async (context, state, session) => {
    const before = context.draft;
    const previous = before.selectedMeetings.filter((row) => idOf(row.offeringId) === offeringId).map((row) => row.slotId).sort();
    const incoming = [...slotIds].sort();
    const offering = state.seats.offerings.find((row) => idOf(row) === offeringId);
    if (incoming.length && offering?.course && state.academic.mandatoryExemptions.has(idOf(offering.course))) {
      throw advisingError(409, 'COURSE_INELIGIBLE', 'This course is excluded from scheduling by an approved removal request for this term');
    }
    const removingOnly = incoming.every((slotId) => previous.includes(slotId));
    if (!removingOnly) {
      if (!offering) throw advisingError(404, 'OFFERING_NOT_FOUND', 'Course offering not found');
      if (offering.publicationStatus !== 'published' || courseEligibility(offering.course, context, state.academic)) {
        throw advisingError(409, 'COURSE_INELIGIBLE', 'Choose an eligible published course for this draft');
      }
      if (incoming.some((slotId) => !state.seats.meetings.some((row) => row.slotId === slotId
        && idOf(row.courseOffering) === offeringId && row.publicationStatus === 'published'))) {
        throw advisingError(409, 'SLOT_UNAVAILABLE', 'A meeting does not belong to this published course offering');
      }
    }
    const after = { ...before, selectedMeetings: [...before.selectedMeetings.filter((row) => idOf(row.offeringId) !== offeringId),
      ...incoming.map((slotId) => ({ slotId, offeringId }))] };
    const mandatory = new Set((before.mandatoryOfferingIds ?? []).map(idOf));
    const other = new Set((before.nonMandatoryOfferingIds ?? []).map(idOf));
    mandatory.delete(offeringId); other.delete(offeringId);
    if (incoming.length) {
      (offering?.course && isMandatory(offering.course, context, state.academic) ? mandatory : other).add(offeringId);
    }
    after.mandatoryOfferingIds = [...mandatory].sort(); after.nonMandatoryOfferingIds = [...other].sort();
    const nextContext = { ...context, draft: after };
    const validation = validateBuilder(nextContext, state);
    // Removing references is always possible even if unrelated stale data is invalid.
    const deferred = new Set(['EMPTY_SCHEDULE', 'MISSING_REQUIRED_SLOTS', 'MISSING_MANDATORY_COURSE', 'MISSING_MANDATORY_ELECTIVE', 'COREQUISITE_UNMET']);
    const blocking = validation.issues.filter((issue) => issue.severity === 'ERROR' && !deferred.has(issue.code));
    if (!removingOnly && blocking.length) throw advisingError(409, blocking[0].code, blocking[0].message, { issues: blocking });
    const unchanged = previous.length === incoming.length && previous.every((slotId, index) => slotId === incoming[index])
      && JSON.stringify((before.mandatoryOfferingIds ?? []).map(idOf).sort()) === JSON.stringify(after.mandatoryOfferingIds)
      && JSON.stringify((before.nonMandatoryOfferingIds ?? []).map(idOf).sort()) === JSON.stringify(after.nonMandatoryOfferingIds);
    if (!unchanged) nextContext.draft = await persistBuilderDraft(before, after, session);
    return { ...builderResponse(nextContext, state), unchanged };
  });
}

// AI Advisor Assistant (Omar, Sprint 3 extra feature): applies a whole proposed selection in one
// transaction. Same locks, revision check and eligibility rules as saveCourseSlots, but stricter:
// the resulting schedule must have no validation error at all, because a proposal is a finished schedule.
export async function replaceScheduleSelection(draftId, actor, selectedMeetings, expectedRevision) {
  return editBuilder(draftId, actor, expectedRevision, async (context, state, session) => {
    const before = context.draft;
    if (before.bachelorProject) throw advisingError(409, 'BACHELOR_PROJECT_TERM', 'Bachelor-project schedules are built in the Schedule Builder');
    const references = selectedMeetings.map(({ slotId, offeringId }) => ({ slotId: String(slotId), offeringId: idOf(offeringId) }));
    if (new Set(references.map((row) => row.slotId)).size !== references.length) throw advisingError(409, 'DUPLICATE_SLOT', 'A meeting may only be selected once');
    for (const offeringId of new Set(references.map((row) => row.offeringId))) {
      const offering = state.seats.offerings.find((row) => idOf(row) === offeringId);
      if (!offering?.course || offering.publicationStatus !== 'published' || courseEligibility(offering.course, context, state.academic)
        || state.academic.mandatoryExemptions.has(idOf(offering.course))) {
        throw advisingError(409, 'COURSE_INELIGIBLE', 'Choose eligible published courses for this draft');
      }
    }
    if (references.some(({ slotId, offeringId }) => !state.seats.meetings.some((row) => row.slotId === slotId
      && idOf(row.courseOffering) === offeringId && row.publicationStatus === 'published'))) {
      throw advisingError(409, 'SLOT_UNAVAILABLE', 'A meeting does not belong to its published course offering');
    }
    const mandatory = new Set(); const other = new Set();
    for (const { offeringId } of references) {
      const course = state.seats.offerings.find((row) => idOf(row) === offeringId).course;
      (isMandatory(course, context, state.academic) ? mandatory : other).add(offeringId);
    }
    const after = { ...before, selectedMeetings: references, mandatoryOfferingIds: [...mandatory].sort(), nonMandatoryOfferingIds: [...other].sort() };
    const nextContext = { ...context, draft: after };
    const blocking = validateBuilder(nextContext, state).issues.filter((issue) => issue.severity === 'ERROR');
    if (blocking.length) throw advisingError(409, blocking[0].code, blocking[0].message, { issues: blocking });
    const key = (draft) => JSON.stringify([draft.selectedMeetings.map((row) => row.slotId).sort(),
      (draft.mandatoryOfferingIds ?? []).map(idOf).sort(), (draft.nonMandatoryOfferingIds ?? []).map(idOf).sort()]);
    const unchanged = key(before) === key(after);
    if (!unchanged) nextContext.draft = await persistBuilderDraft(before, after, session);
    return { ...builderResponse(nextContext, state), unchanged };
  });
}

export async function addBachelorProject(sourceDraftId, actor, academicTermId, expectedRevision) {
  const { draft: source } = await readBuilderContext(sourceDraftId, actor);
  const target = await DraftSchedule.findOne({ student: source.student, academicTerm: academicTermId }).select('_id').lean();
  if (!target) throw advisingError(404, 'BACHELOR_DRAFT_NOT_FOUND', 'Create a draft for the selected Winter or Spring term first.');

  return editBuilder(target._id, actor, expectedRevision, async (context, state, session) => {
    const season = deriveTermDetails(context.term.name)?.season;
    if (!['Winter', 'Spring'].includes(season)) {
      throw advisingError(409, 'BACHELOR_TERM_INVALID', 'Choose a Winter or Spring term for the bachelor project.');
    }
    const before = context.draft;
    const nextContext = { ...context, draft: { ...before, bachelorProject: true } };
    const validation = validateBuilder(nextContext, state);
    const issues = validation.issues.filter(({ code }) => code.startsWith('BACHELOR_'));
    if (issues.length) throw advisingError(409, issues[0].code, issues[0].message, { issues });
    if (!before.bachelorProject) nextContext.draft = await persistBuilderDraft(before, nextContext.draft, session);
    return { ...builderResponse(nextContext, state), unchanged: before.bachelorProject === true };
  });
}

export async function saveLegacyMandatorySelection(draftId, actor, ids, expectedRevision) {
  return editBuilder(draftId, actor, expectedRevision, async (context, state, session) => {
    const before = context.draft;
    const previous = (before.mandatoryOfferingIds ?? []).map(idOf);
    if (ids.some((id) => !previous.includes(id))) throw advisingError(409, 'SLOT_SELECTION_REQUIRED', 'Add courses by selecting their individual meetings');
    const removed = previous.filter((id) => !ids.includes(id));
    if (!removed.length) return { ...builderResponse(context, state), unchanged: true };
    const after = { ...before, mandatoryOfferingIds: [...ids].sort(),
      selectedMeetings: before.selectedMeetings.filter((row) => !removed.includes(idOf(row.offeringId))) };
    context.draft = await persistBuilderDraft(before, after, session);
    return { ...builderResponse(context, state), unchanged: false };
  });
}

export async function markBuilderReady(draftId, actor, expectedRevision) {
  return editBuilder(draftId, actor, expectedRevision, async (context, state, session) => {
    const validation = validateBuilder(context, state);
    if (!validation.valid) throw advisingError(409, 'SCHEDULE_INVALID', 'Correct the blocking validation issues before sharing', { issues: validation.issues });
    if (context.draft.status === READY_FOR_STUDENT_REVIEW) return { ...builderResponse(context, state), unchanged: true };
    context.draft = await persistBuilderDraft(context.draft, { ...context.draft, status: READY_FOR_STUDENT_REVIEW }, session);
    return { ...builderResponse(context, state), unchanged: false };
  });
}

// #81: what still waits on a decision or a payment choice for this student and term.
// Read one at a time: operations in one transaction must not run in parallel.
export async function processingBlockers(draft, session = null) {
  const scope = { student: draft.student, academicTerm: draft.academicTerm };
  const checks = [
    ['SLOT_CHANGE_PENDING', 'A slot-change request is still pending.',
      () => SlotChangeRequest.countDocuments({ ...scope, status: 'PENDING' })],
    ['MANDATORY_REMOVAL_PENDING', 'A mandatory-course removal request still needs a Coordinator decision.',
      () => MandatoryCourseRemovalRequest.countDocuments({ ...scope, status: 'PENDING' })],
    ['EXTRA_HOURS_PENDING', 'An extra-hours request still needs a Coordinator decision.',
      () => ExtraHoursRequest.countDocuments({ ...scope, status: 'PENDING' })],
    ['EXTRA_HOURS_CANCELLATION_PENDING', 'An extra-hours cancellation request still needs a Coordinator decision.',
      () => ExtraHoursRequest.countDocuments({ ...scope, status: 'APPROVED', 'cancellation.status': 'PENDING' })],
    ['EXTRA_HOURS_PAYMENT_PENDING', 'Approved extra hours are still waiting for the student’s payment choice.',
      () => ExtraHoursRequest.countDocuments({
        ...scope, status: 'APPROVED', isPaid: { $ne: true }, hoursActivated: { $ne: true },
        $and: [{ 'cancellation.status': { $ne: 'APPROVED' } }, { 'cancellation.status': { $ne: 'PENDING' } }],
      })],
  ];
  const blockers = [];
  for (const [code, message, count] of checks) {
    const found = await count().session(session);
    if (found) blockers.push({ code, message, count: found });
  }
  return blockers;
}

// One status change under the same term transaction and revision check as every other builder write.
async function changeStatus(draftId, actor, expectedRevision, change) {
  const initial = await DraftSchedule.findById(draftId).select('academicTerm').lean();
  if (!initial) throw advisingError(404, 'DRAFT_NOT_FOUND', 'Draft schedule not found');
  return withOfferingTermTransaction(initial.academicTerm, async (session) => {
    const context = await readBuilderContext(draftId, actor, session);
    if (context.term.isArchived) throw advisingError(409, 'DRAFT_TERM_ARCHIVED', 'The draft term is archived');
    assertRevision(context.draft, expectedRevision);
    return change(context, session);
  }, { lockCurriculum: true });
}

async function recordActivity(context, actor, action, reason, session) {
  await ScheduleActivity.create([{ draft: context.draft._id, student: context.draft.student,
    academicTerm: context.draft.academicTerm, action, scheduleRevision: context.draft.revision,
    performedBy: { user: actor._id, fullName: actor.fullName, email: actor.email, role: actor.role },
    reason }], { session });
}

// #81: finalize a Ready schedule. Blocked by any pending request or unresolved payment choice,
// and by any blocking validation issue (#79), checked again inside the transaction.
export async function processBuilder(draftId, actor, expectedRevision) {
  return changeStatus(draftId, actor, expectedRevision, async (context, session) => {
    const state = await readBuilderState(context, session);
    if (context.draft.status === PROCESSED) return { ...builderResponse(context, state), unchanged: true };
    if (context.draft.status !== READY_FOR_STUDENT_REVIEW) {
      throw advisingError(409, 'SCHEDULE_NOT_READY', 'Mark the schedule Ready for Student Review before processing it');
    }
    const blockers = await processingBlockers(context.draft, session);
    if (blockers.length) {
      throw advisingError(409, 'PROCESSING_BLOCKED', 'Resolve the pending requests before processing', { blockers });
    }
    const validation = validateBuilder(context, state);
    if (!validation.valid) throw advisingError(409, 'SCHEDULE_INVALID', 'Correct the blocking validation issues before processing', { issues: validation.issues });
    context.draft = await persistBuilderDraft(context.draft, { ...context.draft, status: PROCESSED }, session);
    await recordActivity(context, actor, PROCESSED, null, session);
    return { ...builderResponse(context, state), unchanged: false };
  });
}

// #82: return a processed schedule to Draft with a reason. The student cannot see it again
// until it is validated and marked Ready for Student Review again. Selected meetings and seats stay.
export async function reopenBuilder(draftId, actor, expectedRevision, reason) {
  return changeStatus(draftId, actor, expectedRevision, async (context, session) => {
    if (context.draft.status !== PROCESSED) throw advisingError(409, 'SCHEDULE_NOT_PROCESSED', 'Only a processed schedule can be reopened');
    const state = await readBuilderState(context, session);
    context.draft = await persistBuilderDraft(context.draft, { ...context.draft, status: DRAFT }, session);
    await recordActivity(context, actor, 'REOPENED', reason, session);
    return { ...builderResponse(context, state), unchanged: false };
  });
}

// Called by #69 under the same term transaction as the Coordinator decision.
export async function releaseRemovedCourse(draft, offeringIds, session) {
  const before = normalizeDraft(draft); const removed = new Set(offeringIds.map(idOf));
  const after = { ...before, mandatoryOfferingIds: (before.mandatoryOfferingIds ?? []).filter((id) => !removed.has(idOf(id))),
    nonMandatoryOfferingIds: (before.nonMandatoryOfferingIds ?? []).filter((id) => !removed.has(idOf(id))),
    selectedMeetings: before.selectedMeetings.filter((row) => !removed.has(idOf(row.offeringId))) };
  if (selectedIds(before).some((id) => removed.has(id))) return persistBuilderDraft(before, after, session);
  return before;
}

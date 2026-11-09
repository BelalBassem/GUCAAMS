import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import LectureTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialTemplate from '../models/tutorialScheduleTemplateModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import SwapRequest, { normalizePreferences, samePreferences, SWAP_CLOSE_REASON_MESSAGES } from '../models/swapRequestModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { idOf } from '../config/generatedTimetable.js';
import {
  readAssignedSchedule, readTemplateSessions, eligibleSchedulePairs, timetableFromSessions, scheduleSlots,
} from './generatedScheduleReadService.js';

const MAX_ATTEMPTS = 3;

export const swapError = (status, code, message, details = {}) =>
  Object.assign(new Error(message), { status, code, details });
const activeRequestError = (requestId) => swapError(409, 'ACTIVE_SWAP_REQUEST_EXISTS',
  'You already have an open swap request for this term', requestId ? { requestId: idOf(requestId) } : {});
const notFoundError = () => swapError(404, 'SWAP_REQUEST_NOT_FOUND', 'Swap request not found');

// Internal signal: data used for eligibility changed between the read and the transaction.
class EligibilityChanged extends Error {}

export function assertSwapWindow(term, receivedAt) {
  const start = new Date(term.scheduleSwapStart);
  const end = new Date(term.scheduleSwapEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw swapError(409, 'SWAP_WINDOW_NOT_CONFIGURED', 'The schedule swap window is not configured for this term');
  }
  if (receivedAt < start) throw swapError(403, 'SWAP_WINDOW_NOT_OPEN', 'The schedule swap window has not opened yet');
  if (receivedAt >= end) throw swapError(403, 'SWAP_WINDOW_CLOSED', SWAP_CLOSE_REASON_MESSAGES.SWAP_WINDOW_CLOSED);
}

const versions = (rows) => rows.map((row) => `${idOf(row)}:${row.publicationStatus}:${row.__v ?? 0}`).sort();

// Everything eligibility depends on. Reads are sequential because operations
// sharing one transaction session must not run in parallel.
async function readFingerprint(studentId, cohort, session = null) {
  const assignment = await StudentSchedule.findOne({ student: studentId, academicTerm: cohort.academicTerm })
    .select('_id major semesterNumber groupNumber tutorialNumber').session(session).lean();
  const declaration = await ElectiveDeclaration.findOne({ student: studentId, academicTerm: cohort.academicTerm })
    .select('_id revision __v').session(session).lean();
  const lectures = await LectureTemplate.find(cohort).select('_id publicationStatus __v').session(session).lean();
  const tutorials = await TutorialTemplate.find(cohort).select('_id publicationStatus __v').session(session).lean();
  const electives = await ElectiveSchedule.find(cohort).select('_id publicationStatus __v').session(session).lean();
  return JSON.stringify({
    assignment: assignment && [idOf(assignment), idOf(assignment.major), assignment.semesterNumber, assignment.groupNumber, assignment.tutorialNumber],
    declaration: declaration && [idOf(declaration), declaration.revision ?? 0, declaration.__v ?? 0],
    lectures: versions(lectures), tutorials: versions(tutorials), electives: versions(electives),
  });
}

async function loadSwapContext(studentId, receivedAt) {
  const term = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).lean();
  if (!term) throw swapError(404, 'NO_ACTIVE_TERM', 'No active academic term found');
  assertSwapWindow(term, receivedAt);
  const placement = await StudentSchedule.findOne({ student: studentId, academicTerm: term._id }).select('major semesterNumber').lean();
  if (!placement) throw swapError(404, 'NO_ASSIGNED_SCHEDULE', 'No assigned schedule found for the current term');
  const cohort = { academicTerm: term._id, major: placement.major, semesterNumber: placement.semesterNumber };
  // Read before the eligibility data, so any later change is detected inside the transaction.
  const fingerprint = await readFingerprint(studentId, cohort);
  // Returns { term, assignment, sessions, courses }; assignment is the lean StudentSchedule.
  const own = await readAssignedSchedule(studentId, { term });
  const { assignment } = own;
  if (idOf(assignment.major) !== idOf(cohort.major) || assignment.semesterNumber !== cohort.semesterNumber) throw new EligibilityChanged();
  const published = { ...cohort, publicationStatus: 'published' };
  const [lectures, tutorials, electives, declaration] = await Promise.all([
    LectureTemplate.find(published).lean(),
    TutorialTemplate.find(published).lean(),
    ElectiveSchedule.find(published).lean(),
    ElectiveDeclaration.findOne({ student: studentId, academicTerm: term._id }).lean(),
  ]);
  // Provisional "processed" rule, pending team confirmation: the assignment is backed by published templates.
  const processed = lectures.some((row) => row.groupNumber === assignment.groupNumber)
    && tutorials.some((row) => row.groupNumber === assignment.groupNumber && row.tutorialNumber === assignment.tutorialNumber);
  if (!processed) throw swapError(409, 'SCHEDULE_NOT_PROCESSED', 'Your schedule has not been processed yet');
  // Same inputs as #34 (getSwapEligibleGroups); pairs are { groupNumber, tutorialNumber, schedule, ... }.
  const sessions = await readTemplateSessions([...lectures, ...tutorials, ...electives], { selections: declaration?.selections ?? [] });
  return {
    term, cohort, fingerprint, own, assignment,
    courseCodes: [...new Set(own.sessions.map((entry) => entry.courseCode))].sort(),
    pairs: eligibleSchedulePairs(assignment, own.sessions, lectures, tutorials, sessions, electives),
  };
}

export function resolvePreferences(rawPreferences, { assignment, pairs, courseCodes }) {
  // Checked on the raw input so an overlapping "any tutorial" entry cannot hide it.
  if (rawPreferences.some((entry) => entry.tutorialNumber != null
    && entry.groupNumber === assignment.groupNumber && entry.tutorialNumber === assignment.tutorialNumber)) {
    throw swapError(400, 'CURRENT_ASSIGNMENT_SELECTED', 'You cannot select your current group and tutorial');
  }
  if (!pairs.length || !courseCodes.length) {
    throw swapError(409, 'NO_ELIGIBLE_DESTINATIONS', 'No eligible destination groups are available for your schedule');
  }
  const preferences = normalizePreferences(rawPreferences);
  const resolved = [];
  const ineligible = [];
  for (const preference of preferences) {
    // eligibleSchedulePairs already excludes the student's own group/tutorial pair.
    const matches = pairs.filter((pair) => pair.groupNumber === preference.groupNumber
      && (preference.tutorialNumber === null || pair.tutorialNumber === preference.tutorialNumber));
    if (!matches.length) ineligible.push(preference);
    else resolved.push({ ...preference, eligibleTutorials: matches.map(({ tutorialNumber, schedule }) => ({ tutorialNumber, schedule })) });
  }
  if (ineligible.length) {
    throw swapError(400, 'INELIGIBLE_PREFERENCE', 'Some selected destinations are not eligible for a swap', { preferences: ineligible });
  }
  return { preferences, resolved };
}

function serializeRequest(request, context, resolved) {
  const document = request.toObject ? request.toObject() : request;
  return {
    _id: idOf(document),
    status: document.status,
    term: { _id: idOf(context.term), name: context.term.name },
    originalAssignment: { groupNumber: document.originalAssignment.groupNumber, tutorialNumber: document.originalAssignment.tutorialNumber },
    currentSchedule: timetableFromSessions(context.own.sessions),
    slots: scheduleSlots,
    preferences: resolved,
    submittedAt: document.submittedAt,
    lastEditedAt: document.lastEditedAt ?? null,
  };
}

// Recomputes eligibility outside the transaction (the shared read functions take no session),
// then proves it is still current under the term and curriculum locks. The receipt time is fixed.
async function writeWithFreshEligibility(studentId, rawPreferences, receivedAt, write) {
  if (!(receivedAt instanceof Date) || Number.isNaN(receivedAt.getTime())) throw new Error('A trusted server receipt time is required');
  await SwapRequest.init(); // Index builds cannot run inside a transaction.
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const context = await loadSwapContext(studentId, receivedAt);
      const { preferences, resolved } = resolvePreferences(rawPreferences, context);
      return await withOfferingTermTransaction(context.term._id, async (session) => {
        const term = await AcademicTerm.findById(context.term._id).session(session).lean();
        if (!term?.isActive || term.isArchived) throw new EligibilityChanged();
        assertSwapWindow(term, receivedAt);
        if (await readFingerprint(studentId, context.cohort, session) !== context.fingerprint) throw new EligibilityChanged();
        return write({ session, context, preferences, resolved });
      }, { lockCurriculum: true });
    } catch (error) {
      if (error instanceof EligibilityChanged) continue;
      // A duplicate key aborts the whole transaction; nothing was written.
      if (error?.code === 11000) throw activeRequestError();
      // A request closed or changed concurrently bumps its version, so the edit's save is rejected.
      if (['VersionError', 'DocumentNotFoundError'].includes(error?.name)) {
        throw swapError(409, 'SWAP_REQUEST_CHANGED', 'This swap request changed; reload and try again');
      }
      throw error;
    }
  }
  throw swapError(409, 'SCHEDULE_CHANGED', 'Your schedule or eligibility changed while saving; please review and try again');
}

export async function submitSwapRequest(studentId, rawPreferences, receivedAt) {
  return writeWithFreshEligibility(studentId, rawPreferences, receivedAt, async ({ session, context, preferences, resolved }) => {
    const { term, cohort, assignment, courseCodes } = context;
    const existing = await SwapRequest.findOne({ student: studentId, academicTerm: term._id, status: 'OPEN' })
      .select('_id').session(session).lean();
    if (existing) throw activeRequestError(existing._id);
    const request = new SwapRequest({
      student: studentId, academicTerm: term._id, major: cohort.major, semesterNumber: cohort.semesterNumber,
      originalAssignment: { studentSchedule: assignment._id, groupNumber: assignment.groupNumber, tutorialNumber: assignment.tutorialNumber },
      courseCodes, preferences, submittedAt: receivedAt,
    });
    await request.save({ session });
    return { request: serializeRequest(request, context, resolved) };
  });
}

export async function editSwapRequest(studentId, requestId, rawPreferences, receivedAt) {
  // Requests owned by other students are reported as missing, without revealing that they exist.
  if (!await SwapRequest.exists({ _id: requestId, student: studentId })) throw notFoundError();
  return writeWithFreshEligibility(studentId, rawPreferences, receivedAt, async ({ session, context, preferences, resolved }) => {
    // Re-read under the locks: a request closed before this point is refused here, and one closed
    // afterwards bumps its version, so the save below fails instead of overwriting the closure.
    const request = await SwapRequest.findOne({ _id: requestId, student: studentId }).session(session);
    if (!request) throw notFoundError();
    if (request.status !== 'OPEN') throw swapError(409, 'SWAP_REQUEST_NOT_OPEN', 'Only open swap requests can be edited');
    const { assignment, term } = context;
    if (idOf(request.academicTerm) !== idOf(term)) {
      throw swapError(409, 'SWAP_REQUEST_NOT_OPEN', 'This swap request is for a term that is no longer active');
    }
    // The request must still describe the student's live StudentSchedule record, group and tutorial.
    const original = request.originalAssignment;
    if (idOf(original.studentSchedule) !== idOf(assignment)
      || original.groupNumber !== assignment.groupNumber || original.tutorialNumber !== assignment.tutorialNumber) {
      throw swapError(409, 'SWAP_REQUEST_STALE', SWAP_CLOSE_REASON_MESSAGES.ASSIGNMENT_CHANGED);
    }
    // Identical normalized preferences are a successful no-op: nothing is saved and updatedAt is kept.
    if (samePreferences(request.preferences.map((entry) => entry.toObject?.() ?? entry), preferences)) {
      return { request: serializeRequest(request, context, resolved), unchanged: true };
    }
    request.preferences = preferences;
    request.lastEditedAt = receivedAt;
    await request.save({ session });
    return { request: serializeRequest(request, context, resolved), unchanged: false };
  });
}

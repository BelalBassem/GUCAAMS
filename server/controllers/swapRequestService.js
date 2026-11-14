import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import LectureTemplate from '../models/lectureScheduleTemplateModel.js';
import TutorialTemplate from '../models/tutorialScheduleTemplateModel.js';
import ElectiveSchedule from '../models/electiveScheduleModel.js';
import ElectiveDeclaration from '../models/electiveDeclarationModel.js';
import SwapRequest, { normalizePreferences, samePreferences, SWAP_CLOSE_REASON_MESSAGES } from '../models/swapRequestModel.js';
import User from '../models/userModel.js';
import { withOfferingTermTransaction, CURRICULUM_LOCK_ID } from '../config/offeringTransactions.js';
import { idOf } from '../config/generatedTimetable.js';
import { selectionsFitSchedule } from '../config/electiveTimetable.js';
import { assertNormalSeatCapacity } from '../config/advisingSeats.js';
import { lockStudentsForAcademicRecords } from './academicRecordWriteService.js';
import { notifySwapCompleted, notifySwapOpened } from '../config/notifications.js';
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

// A legacy lecture-only entry: tutorialNumber missing or null. Callers that did not read
// preferences pass undefined, which is never treated as legacy.
const hasLegacyPreference = (preferences) => (preferences ?? []).some((entry) => entry?.tutorialNumber == null);

// #38: why an OPEN request is no longer valid, or null. Only these three cases expire a request, in
// this priority order; eligibility changes (electives, destinations) are re-checked live by #36/#37 instead.
export function staleReason(request, { activeTerm, liveAssignment, asOf }) {
  if (!activeTerm || idOf(request.academicTerm) !== idOf(activeTerm)) return 'SWAP_WINDOW_CLOSED';
  const end = new Date(activeTerm.scheduleSwapEnd);
  if (!Number.isNaN(end.getTime()) && asOf >= end) return 'SWAP_WINDOW_CLOSED';
  const original = request.originalAssignment;
  if (!liveAssignment || idOf(liveAssignment) !== idOf(original.studentSchedule)
    || idOf(liveAssignment.major) !== idOf(request.major) || liveAssignment.semesterNumber !== request.semesterNumber
    || liveAssignment.groupNumber !== original.groupNumber || liveAssignment.tutorialNumber !== original.tutorialNumber) {
    return 'ASSIGNMENT_CHANGED';
  }
  if (hasLegacyPreference(request.preferences)) return 'TUTORIAL_SELECTION_REQUIRED';
  return null;
}

// Reads are sequential because operations sharing one transaction session must not run in parallel.
async function findStaleOpenRequests(studentId, asOf, session = null) {
  const open = await SwapRequest.find({ student: studentId, status: 'OPEN' })
    .select('_id academicTerm major semesterNumber originalAssignment preferences __v').session(session).lean();
  if (!open.length) return { activeTerm: null, stale: [] };
  const activeTerm = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).session(session).lean();
  const liveAssignment = activeTerm ? await StudentSchedule.findOne({ student: studentId, academicTerm: activeTerm._id })
    .select('_id major semesterNumber groupNumber tutorialNumber').session(session).lean() : null;
  const stale = open.map((request) => ({ request, reason: staleReason(request, { activeTerm, liveAssignment, asOf }) }))
    .filter((entry) => entry.reason);
  return { activeTerm, stale };
}

// Persists EXPIRED for the student's own genuinely stale OPEN requests in its own committed
// transaction, run before (never inside) the caller's transaction, so a later failure of the
// calling POST, PATCH or GET cannot roll it back. Writes nothing when nothing is stale.
export async function expireStaleOpenRequests(studentId, asOf) {
  const preview = await findStaleOpenRequests(studentId, asOf);
  if (!preview.stale.length) return [];
  await SwapRequest.init(); // Index builds cannot run inside a transaction.
  // The curriculum lock also serializes with term activation; the term lock with assignment writers.
  return withOfferingTermTransaction(preview.activeTerm?._id ?? CURRICULUM_LOCK_ID, async (session) => {
    const { stale } = await findStaleOpenRequests(studentId, asOf, session);
    const expired = [];
    for (const { request, reason } of stale) {
      // Conditional on OPEN and the version just read.
      const result = await SwapRequest.updateOne({ _id: request._id, status: 'OPEN', __v: request.__v ?? 0 },
        { $set: { status: 'EXPIRED', closedAt: asOf, closeReason: reason } }, { session });
      if (result.matchedCount === 1) { expired.push({ requestId: idOf(request), reason }); continue; }
      // Changed meanwhile: closed requests are left untouched; a still-open one is never overwritten blindly.
      const current = await SwapRequest.findOne({ _id: request._id }).select('status').session(session).lean();
      if (current?.status === 'OPEN') throw swapError(409, 'SWAP_REQUEST_CHANGED', 'This swap request changed; reload and try again');
    }
    return expired;
  }, { lockCurriculum: true });
}

// The response a PATCH on a request expired by its own expiry pass received before #38. Only
// reachable inside the PATCH transaction; earlier checks keep their original responses.
function expiredRequestError(reason) {
  if (reason === 'ASSIGNMENT_CHANGED') return swapError(409, 'SWAP_REQUEST_STALE', SWAP_CLOSE_REASON_MESSAGES.ASSIGNMENT_CHANGED);
  if (reason === 'TUTORIAL_SELECTION_REQUIRED') {
    return swapError(409, 'SWAP_REQUEST_NOT_OPEN', SWAP_CLOSE_REASON_MESSAGES.TUTORIAL_SELECTION_REQUIRED, { closeReason: reason });
  }
  return swapError(409, 'SWAP_REQUEST_NOT_OPEN', 'This swap request is for a term that is no longer active');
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
    term, cohort, fingerprint, own, assignment, lectures, tutorials, electives, declaration,
    courseCodes: [...new Set(own.sessions.map((entry) => entry.courseCode))].sort(),
    pairs: eligibleSchedulePairs(assignment, own.sessions, lectures, tutorials, sessions, electives),
  };
}

export function resolvePreferences(rawPreferences, { assignment, pairs, courseCodes }) {
  // Backstop for the controller's validation: every preference is an exact lecture group and tutorial.
  if (rawPreferences.some((entry) => entry.tutorialNumber == null)) {
    throw swapError(400, 'INVALID_REQUEST', 'Every desired group must include a tutorial');
  }
  if (rawPreferences.some((entry) => entry.groupNumber === assignment.groupNumber
    && entry.tutorialNumber === assignment.tutorialNumber)) {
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
      && pair.tutorialNumber === preference.tutorialNumber);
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
async function writeWithFreshEligibility(studentId, rawPreferences, receivedAt, write, { beforeAttempt } = {}) {
  if (!(receivedAt instanceof Date) || Number.isNaN(receivedAt.getTime())) throw new Error('A trusted server receipt time is required');
  await SwapRequest.init(); // Index builds cannot run inside a transaction.
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      // Runs and commits before this attempt's own transaction (the #38 expiry pass).
      await beforeAttempt?.();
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
  const result = await writeWithFreshEligibility(studentId, rawPreferences, receivedAt, async ({ session, context, preferences, resolved }) => {
    const { term, cohort, assignment, courseCodes } = context;
    const existing = await SwapRequest.findOne({ student: studentId, academicTerm: term._id, status: 'OPEN' })
      .select('_id academicTerm major semesterNumber originalAssignment').session(session).lean();
    if (existing) {
      // Became stale after this attempt's expiry pass: retry, so the pass commits its expiry first.
      if (staleReason(existing, { activeTerm: term, liveAssignment: assignment, asOf: receivedAt })) throw new EligibilityChanged();
      throw activeRequestError(existing._id);
    }
    const request = new SwapRequest({
      student: studentId, academicTerm: term._id, major: cohort.major, semesterNumber: cohort.semesterNumber,
      originalAssignment: { studentSchedule: assignment._id, groupNumber: assignment.groupNumber, tutorialNumber: assignment.tutorialNumber },
      courseCodes, preferences, submittedAt: receivedAt,
    });
    await request.save({ session });
    return { request: serializeRequest(request, context, resolved) };
  }, { beforeAttempt: () => expireStaleOpenRequests(studentId, receivedAt) });
  // #117 - after the request is saved, so a failed notification never undoes it.
  await notifySwapOpened(studentId);
  return result;
}

export async function editSwapRequest(studentId, requestId, rawPreferences, receivedAt) {
  // Requests owned by other students are reported as missing, without revealing that they exist.
  if (!await SwapRequest.exists({ _id: requestId, student: studentId })) throw notFoundError();
  // Stale requests are expired and committed before each attempt. The pass only records whether the
  // target was one, so the existing checks keep their order and responses (e.g. 404 NO_ACTIVE_TERM).
  let expiredTarget = null;
  const expireStale = async () => {
    const target = (await expireStaleOpenRequests(studentId, receivedAt)).find((entry) => entry.requestId === idOf(requestId));
    if (target) expiredTarget = target;
  };
  return writeWithFreshEligibility(studentId, rawPreferences, receivedAt, async ({ session, context, preferences, resolved }) => {
    // Re-read under the locks: a request closed before this point is refused here, and one closed
    // afterwards bumps its version, so the save below fails instead of overwriting the closure.
    const request = await SwapRequest.findOne({ _id: requestId, student: studentId }).session(session);
    if (!request) throw notFoundError();
    if (expiredTarget && request.status === 'EXPIRED') throw expiredRequestError(expiredTarget.reason);
    if (request.status !== 'OPEN') throw swapError(409, 'SWAP_REQUEST_NOT_OPEN', 'Only open swap requests can be edited');
    const { assignment, term } = context;
    // The request must still be for the active term and describe the student's live StudentSchedule
    // record, group and tutorial. If not, it became stale after this attempt's expiry pass: retry so
    // the pass persists the expiry and the response above is returned.
    const original = request.originalAssignment;
    if (idOf(request.academicTerm) !== idOf(term) || idOf(original.studentSchedule) !== idOf(assignment)
      || original.groupNumber !== assignment.groupNumber || original.tutorialNumber !== assignment.tutorialNumber) {
      throw new EligibilityChanged();
    }
    // Identical normalized preferences are a successful no-op: nothing is saved and updatedAt is kept.
    if (samePreferences(request.preferences.map((entry) => entry.toObject?.() ?? entry), preferences)) {
      return { request: serializeRequest(request, context, resolved), unchanged: true };
    }
    request.preferences = preferences;
    request.lastEditedAt = receivedAt;
    await request.save({ session });
    return { request: serializeRequest(request, context, resolved), unchanged: false };
  }, { beforeAttempt: expireStale });
}

// #39: the student withdraws their own OPEN request. Only the request changes; schedules,
// declarations and academic records are never touched. Genuinely stale requests are first
// persisted as EXPIRED by the #38 pass, so they are refused with their stored reason.
function notWithdrawableError(request) {
  // The caller's own request only: never another student's details or a completion record.
  const reason = request.status === 'EXPIRED' ? request.closeReason ?? null : null;
  return swapError(409, 'SWAP_REQUEST_NOT_OPEN', 'Only open swap requests can be withdrawn', {
    status: request.status, closeReason: reason, closeMessage: reason ? SWAP_CLOSE_REASON_MESSAGES[reason] : null,
  });
}

export async function withdrawSwapRequest(studentId, requestId, receivedAt) {
  if (!(receivedAt instanceof Date) || Number.isNaN(receivedAt.getTime())) throw new Error('A trusted server receipt time is required');
  // Requests owned by other students are reported as missing, without revealing that they exist.
  if (!await SwapRequest.exists({ _id: requestId, student: studentId })) throw notFoundError();
  await SwapRequest.init(); // Index builds cannot run inside a transaction.
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    // Deadline passed, older term or changed assignment: expiry is committed before this attempt.
    await expireStaleOpenRequests(studentId, receivedAt);
    const preview = await SwapRequest.findOne({ _id: requestId, student: studentId }).select('academicTerm status closeReason').lean();
    if (!preview) throw notFoundError();
    if (preview.status !== 'OPEN') throw notWithdrawableError(preview);
    try {
      return await withOfferingTermTransaction(preview.academicTerm, async (session) => {
        // Fresh data under the term and curriculum locks, which completion (#37), edits (#35) and
        // expiry (#38) also take, so none of them can interleave with this withdrawal.
        const request = await SwapRequest.findOne({ _id: requestId, student: studentId })
          .select('_id student academicTerm major semesterNumber status originalAssignment preferences submittedAt lastEditedAt closedAt closeReason __v')
          .session(session).lean();
        if (!request) throw notFoundError();
        if (request.status !== 'OPEN') throw notWithdrawableError(request);
        // Became stale after this attempt's expiry pass: retry, so the pass persists the expiry first.
        const activeTerm = await AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } }).session(session).lean();
        const liveAssignment = activeTerm ? await StudentSchedule.findOne({ student: studentId, academicTerm: activeTerm._id })
          .select('_id major semesterNumber groupNumber tutorialNumber').session(session).lean() : null;
        if (staleReason(request, { activeTerm, liveAssignment, asOf: receivedAt })) throw new EligibilityChanged();
        // Conditional on the state just read. closeReason is written explicitly so the stored request always
        // matches the WITHDRAWN rule, and a request carrying a completion record is never withdrawn (it cannot
        // be cleared by an update). The model hook adds the version bump and runs validators.
        const result = await SwapRequest.updateOne(
          { _id: request._id, student: studentId, status: 'OPEN', __v: request.__v ?? 0, completion: null },
          { $set: { status: 'WITHDRAWN', closedAt: receivedAt, closeReason: null } },
          { session },
        );
        if (result.matchedCount !== 1) throw swapError(409, 'SWAP_REQUEST_CHANGED', 'This swap request changed; reload and try again');
        const term = await AcademicTerm.findById(request.academicTerm).select('_id name').session(session).lean();
        // Same shape as the #38 history entry; the fields set here are exactly the ones just persisted.
        return { request: serializeMyRequest({ ...request, status: 'WITHDRAWN', closedAt: receivedAt, closeReason: null }, studentId, term) };
      }, { lockCurriculum: true });
    } catch (error) {
      if (error instanceof EligibilityChanged) continue;
      throw error;
    }
  }
  throw swapError(409, 'SWAP_REQUEST_CHANGED', 'This swap request changed; reload and try again');
}

// #36: anonymous visibility of other students' OPEN requests. Read-only; completion (#37)
// must validate permissions and eligibility again under its own transaction.

// Exact pair only: a preference matches only when both its lecture group and tutorial equal the
// viewer's current ones. The requester's current groups are not compared.
export const acceptsAssignment = (preferences, { groupNumber, tutorialNumber }) => preferences.some((entry) =>
  entry.groupNumber === groupNumber && entry.tutorialNumber === tutorialNumber);

const sameCodeSet = (first, second) => first.size === second.size && [...first].every((code) => second.has(code));

// The requester's complete processed timetable: published lecture and tutorial templates plus
// the published elective schedule of the pair, limited to the requester's declared alternatives.
// Returns null when the schedule is not processed or the declaration is unsupported (as readAssignedSchedule).
function pairSessions({ groupNumber, tutorialNumber }, selections, { lectures, tutorials, electives }, sessions) {
  const lecture = lectures.find((row) => row.groupNumber === groupNumber);
  const tutorial = tutorials.find((row) => row.groupNumber === groupNumber && row.tutorialNumber === tutorialNumber);
  if (!lecture || !tutorial) return null;
  const elective = electives.find((row) => row.groupNumber === groupNumber && row.tutorialNumber === tutorialNumber);
  if (selections.length && (!elective || selections.some((choice) => !elective.blocks.some((block) => block.blockNumber === choice.blockNumber
    && block.options.some((option) => idOf(option.courseOffering) === idOf(choice.courseOffering)))))) return null;
  const sources = new Set([idOf(lecture), idOf(tutorial), ...(elective ? [idOf(elective)] : [])]);
  return sessions.filter((entry) => sources.has(entry.sourceTemplateId));
}

// Rules on the request and its owner's live StudentSchedule, before any session reads.
export function filterCurrentRequests(requests, { viewerId, cohort, assignment, liveAssignments, activeStudentIds }) {
  return requests.filter((request) => {
    // A request with any legacy lecture-only preference is never shown (#36) or completable (#37),
    // even before its owner's next action expires it with TUTORIAL_SELECTION_REQUIRED.
    if (!Array.isArray(request.preferences) || hasLegacyPreference(request.preferences)) return false;
    const owner = idOf(request.student);
    if (owner === idOf(viewerId) || !activeStudentIds.has(owner)) return false;
    if (!acceptsAssignment(request.preferences, assignment)) return false;
    const live = liveAssignments.get(owner);
    const original = request.originalAssignment;
    return Boolean(live) && idOf(live) === idOf(original.studentSchedule)
      && idOf(live.major) === idOf(cohort.major) && live.semesterNumber === cohort.semesterNumber
      && live.groupNumber === original.groupNumber && live.tutorialNumber === original.tutorialNumber;
  });
}

// Whitelist: never the student, their StudentSchedule, declaration or timestamps.
export function serializeVisibleRequest(request, sessions) {
  const { groupNumber, tutorialNumber } = request.originalAssignment;
  return {
    requestId: idOf(request),
    requesterGroup: { groupNumber, tutorialNumber },
    requesterSchedule: timetableFromSessions(sessions),
    desiredGroups: normalizePreferences(request.preferences)
      .map((entry) => ({ groupNumber: entry.groupNumber, tutorialNumber: entry.tutorialNumber ?? null })),
  };
}

async function loadVisibilityContext(studentId, receivedAt) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try { return await loadSwapContext(studentId, receivedAt); } catch (error) {
      if (!(error instanceof EligibilityChanged)) throw error;
    }
  }
  throw swapError(409, 'SCHEDULE_CHANGED', 'Your schedule changed while loading; please try again');
}

// The #36 rules for one viewer and a set of candidate requests; shared by the listing and by
// completion (#37). Returns the visible ones, oldest first, with the requester's complete sessions.
async function evaluateVisibleRequests(studentId, context, candidates) {
  const { term, cohort, assignment } = context;
  const owners = [...new Set(candidates.map((request) => idOf(request.student)))];
  if (!owners.length) return [];
  const liveRows = await StudentSchedule.find({ student: { $in: owners }, academicTerm: term._id })
    .select('_id student major semesterNumber groupNumber tutorialNumber').lean();
  const activeRows = await User.find({ _id: { $in: owners }, role: 'normal_student', isActive: true }).select('_id').lean();
  const current = filterCurrentRequests(candidates, {
    viewerId: studentId, cohort, assignment,
    liveAssignments: new Map(liveRows.map((row) => [idOf(row.student), row])),
    activeStudentIds: new Set(activeRows.map(idOf)),
  });
  if (!current.length) return [];
  const declarationRows = await ElectiveDeclaration.find({ student: { $in: current.map((row) => row.student) }, academicTerm: term._id })
    .select('student selections').lean();
  const selectionsByOwner = new Map(declarationRows.map((row) => [idOf(row.student), row.selections ?? []]));
  const viewerCodes = new Set(context.courseCodes);
  const templates = [...context.lectures, ...context.tutorials, ...context.electives];
  const sessionsBySelections = new Map();
  const visible = [];
  // Oldest first; timestamps are used for ordering only and are not returned.
  current.sort((a, b) => new Date(a.submittedAt) - new Date(b.submittedAt) || idOf(a).localeCompare(idOf(b)));
  for (const request of current) {
    // Each requester's own elective declaration decides their course set; identical selections share one read.
    const selections = selectionsByOwner.get(idOf(request.student)) ?? [];
    const key = JSON.stringify(selections.map((row) => [row.blockNumber, idOf(row.courseOffering)]).sort());
    if (!sessionsBySelections.has(key)) sessionsBySelections.set(key, await readTemplateSessions(templates, { selections }));
    const allSessions = sessionsBySelections.get(key);
    const sessions = pairSessions(request.originalAssignment, selections, context, allSessions);
    if (!sessions || !sameCodeSet(new Set(sessions.map((entry) => entry.courseCode)), viewerCodes)) continue;
    visible.push({ request, sessions, selections, allSessions });
  }
  return visible;
}

export async function listVisibleSwapRequests(studentId, receivedAt) {
  if (!(receivedAt instanceof Date) || Number.isNaN(receivedAt.getTime())) throw new Error('A trusted server receipt time is required');
  // Window, active term, the viewer's assignment and processed schedule are checked here, as in #35.
  const context = await loadVisibilityContext(studentId, receivedAt);
  const { term, cohort, assignment } = context;
  const result = (requests) => ({
    term: { _id: idOf(term), name: term.name },
    currentAssignment: { groupNumber: assignment.groupNumber, tutorialNumber: assignment.tutorialNumber },
    requests, slots: scheduleSlots,
  });
  // Requests desiring the viewer's exact current pair; the viewer's own request is not needed.
  const candidates = await SwapRequest.find({ ...cohort, status: 'OPEN', student: { $ne: studentId },
    preferences: { $elemMatch: { groupNumber: assignment.groupNumber, tutorialNumber: assignment.tutorialNumber } } })
    .select('_id student originalAssignment preferences submittedAt').lean();
  const visible = await evaluateVisibleRequests(studentId, context, candidates);
  return result(visible.map(({ request, sessions }) => serializeVisibleRequest(request, sessions)));
}

// #37: the completer moves into the requester's group/tutorial and the requester into theirs.
// The request ID alone authorizes nothing: the #36 rules and both directions are re-checked,
// then proven current under the term, curriculum and student locks before one atomic write.
const requestChanged = () => swapError(409, 'SWAP_REQUEST_CHANGED', 'This swap request changed; reload and try again');
const samePair = (first, second) => first.groupNumber === second.groupNumber && first.tutorialNumber === second.tutorialNumber;

// Reads and checks everything outside the transaction (the shared read functions take no session).
async function prepareSwap(studentId, requestId, receivedAt) {
  const context = await loadSwapContext(studentId, receivedAt);
  const { cohort, assignment } = context;
  // Requests outside the completer's term and cohort, and their own, are reported as missing.
  const request = await SwapRequest.findOne({ _id: requestId, ...cohort })
    .select('_id student status originalAssignment preferences submittedAt __v').lean();
  if (!request || idOf(request.student) === idOf(studentId)) throw notFoundError();
  if (request.status !== 'OPEN') throw swapError(409, 'SWAP_REQUEST_NOT_OPEN', 'This swap request is no longer open');
  // Read before the requester's eligibility data, so any later change is detected inside the transaction.
  const requesterFingerprint = await readFingerprint(request.student, cohort);
  const [match] = await evaluateVisibleRequests(studentId, context, [request]);
  if (!match) throw notFoundError();
  const target = request.originalAssignment;
  // Completer -> requester's pair: #34 eligibility and the completer's declared electives.
  const destination = context.pairs.find((pair) => samePair(pair, target));
  const electiveAt = (pair) => context.electives.find((row) => samePair(row, pair));
  if (!destination || !selectionsFitSchedule(context.declaration?.selections ?? [], electiveAt(target))) throw notFoundError();
  // Requester -> completer's pair: the same course codes under the requester's own electives.
  const requesterAtCompleter = pairSessions(assignment, match.selections, context, match.allSessions);
  if (!requesterAtCompleter || !sameCodeSet(new Set(requesterAtCompleter.map((entry) => entry.courseCode)),
    new Set(match.sessions.map((entry) => entry.courseCode)))) throw notFoundError();
  return { context, request, requesterFingerprint, destination };
}

async function executeSwap(session, studentId, receivedAt, { context, request, requesterFingerprint, destination }) {
  const { cohort, assignment } = context;
  const term = await AcademicTerm.findById(context.term._id).session(session).lean();
  if (!term?.isActive || term.isArchived) throw new EligibilityChanged();
  assertSwapWindow(term, receivedAt);
  // The shared student lock serializes with elective-declaration, grade and standing writers.
  let locked;
  try {
    locked = await lockStudentsForAcademicRecords([studentId, request.student], session);
  } catch (error) {
    if (error?.status === 409) throw new EligibilityChanged();
    throw error;
  }
  if (locked.some((student) => student.role !== 'normal_student' || !student.isActive)) throw new EligibilityChanged();
  if (await readFingerprint(studentId, cohort, session) !== context.fingerprint) throw new EligibilityChanged();
  if (await readFingerprint(request.student, cohort, session) !== requesterFingerprint) throw new EligibilityChanged();
  const stored = await SwapRequest.findOne({ _id: request._id }).select('status __v').session(session).lean();
  if (stored?.status !== 'OPEN') throw swapError(409, 'SWAP_REQUEST_NOT_OPEN', 'This swap request is no longer open');
  if ((stored.__v ?? 0) !== (request.__v ?? 0)) throw new EligibilityChanged();

  const from = { groupNumber: assignment.groupNumber, tutorialNumber: assignment.tutorialNumber };
  const to = { groupNumber: request.originalAssignment.groupNumber, tutorialNumber: request.originalAssignment.tutorialNumber };
  // Every write is conditional on the state just verified; any mismatch aborts the whole transaction.
  const completed = await SwapRequest.updateOne({ _id: request._id, status: 'OPEN', __v: request.__v ?? 0 },
    { $set: { status: 'COMPLETED', closedAt: receivedAt, completion: { completedBy: studentId, requesterNewAssignment: from } } },
    { session });
  if (completed.matchedCount !== 1) throw requestChanged();
  const move = async (scheduleId, owner, current, next) => (await StudentSchedule.updateOne(
    { _id: scheduleId, student: owner, academicTerm: term._id, ...current }, { $set: next }, { session })).matchedCount === 1;
  if (!await move(request.originalAssignment.studentSchedule, request.student, to, from)) throw requestChanged();
  if (!await move(assignment._id, studentId, from, to)) throw requestChanged();
  await assertNormalSeatCapacity(term._id, session);
  // The completer's own OPEN request no longer describes their schedule.
  const ownRequest = await SwapRequest.findOne({ student: studentId, academicTerm: term._id, status: 'OPEN' })
    .select('_id __v').session(session).lean();
  if (ownRequest) {
    const expired = await SwapRequest.updateOne({ _id: ownRequest._id, status: 'OPEN', __v: ownRequest.__v ?? 0 },
      { $set: { status: 'EXPIRED', closedAt: receivedAt, closeReason: 'ASSIGNMENT_CHANGED' } }, { session });
    if (expired.matchedCount !== 1) throw requestChanged();
  }
  // Anonymous: never the requester, their StudentSchedule or the completion record.
  return { requestId: idOf(request), status: 'COMPLETED', previousAssignment: from, newAssignment: to,
    schedule: destination.schedule, slots: scheduleSlots, expiredRequestId: ownRequest ? idOf(ownRequest) : null };
}

export async function completeSwapRequest(studentId, requestId, receivedAt) {
  if (!(receivedAt instanceof Date) || Number.isNaN(receivedAt.getTime())) throw new Error('A trusted server receipt time is required');
  await SwapRequest.init(); // Index builds cannot run inside a transaction.
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const prepared = await prepareSwap(studentId, requestId, receivedAt);
      const result = await withOfferingTermTransaction(prepared.context.term._id,
        (session) => executeSwap(session, studentId, receivedAt, prepared), { lockCurriculum: true });
      // #117 - after the swap is committed. Each student only learns their own new group.
      await notifySwapCompleted({ requesterId: prepared.request.student, completerId: studentId,
        requesterNewAssignment: result.previousAssignment, completerNewAssignment: result.newAssignment });
      return result;
    } catch (error) {
      if (error instanceof EligibilityChanged) continue;
      throw error;
    }
  }
  throw swapError(409, 'SCHEDULE_CHANGED', 'Your schedule or eligibility changed while swapping; please review and try again');
}

// #38: the student's own requests and the swaps they completed, newest activity first.
const pairOf = (value) => (value ? { groupNumber: value.groupNumber, tutorialNumber: value.tutorialNumber } : null);

// Allow-lists only. A requester never sees completion.completedBy; a completer never sees the
// requester, their preferences, timestamps, course codes or any StudentSchedule ID.
export function serializeMyRequest(row, studentId, term) {
  const base = { requestId: idOf(row), status: row.status, term: { _id: idOf(row.academicTerm), name: term?.name ?? null } };
  if (idOf(row.student) !== idOf(studentId)) {
    return { ...base, role: 'COMPLETER',
      previousAssignment: pairOf(row.completion?.requesterNewAssignment), newAssignment: pairOf(row.originalAssignment),
      completedAt: row.closedAt ?? null };
  }
  return { ...base, role: 'REQUESTER',
    originalAssignment: pairOf(row.originalAssignment),
    preferences: normalizePreferences(row.preferences ?? []),
    newAssignment: row.status === 'COMPLETED' ? pairOf(row.completion?.requesterNewAssignment) : null,
    submittedAt: row.submittedAt, lastEditedAt: row.lastEditedAt ?? null, closedAt: row.closedAt ?? null,
    closeReason: row.closeReason ?? null, closeMessage: row.closeReason ? SWAP_CLOSE_REASON_MESSAGES[row.closeReason] : null };
}

export async function listMySwapRequests(studentId, asOf) {
  if (!(asOf instanceof Date) || Number.isNaN(asOf.getTime())) throw new Error('A trusted server receipt time is required');
  // Persist genuine expiry first, so every status returned is the stored status.
  await expireStaleOpenRequests(studentId, asOf);
  const rows = await SwapRequest.find({ $or: [{ student: studentId }, { 'completion.completedBy': studentId }] })
    .select('_id student academicTerm status originalAssignment preferences submittedAt lastEditedAt closedAt closeReason completion').lean();
  const own = (row) => idOf(row.student) === idOf(studentId) || idOf(row.completion?.completedBy) === idOf(studentId);
  const unique = [...new Map(rows.filter(own).map((row) => [idOf(row), row])).values()];
  const termIds = [...new Set(unique.map((row) => idOf(row.academicTerm)))];
  const terms = termIds.length ? await AcademicTerm.find({ _id: { $in: termIds } }).select('_id name').lean() : [];
  const termById = new Map(terms.map((term) => [idOf(term), term]));
  // Ordering only; the requester's own timestamps are not returned to a completer.
  const activity = (row) => new Date(row.closedAt ?? row.lastEditedAt ?? row.submittedAt).getTime();
  unique.sort((a, b) => activity(b) - activity(a) || idOf(b).localeCompare(idOf(a)));
  return { requests: unique.map((row) => serializeMyRequest(row, studentId, termById.get(idOf(row.academicTerm)))) };
}

import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import ScheduleActivity from '../models/scheduleActivityModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import MandatoryCourseRemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import SwapRequest from '../models/swapRequestModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import mongoose from 'mongoose';
import { readSeatState } from '../config/advisingSeats.js';
import { normalizeDraft, readBuilderState, validateBuilder } from './advisingScheduleService.js';
import { idOf } from '../config/generatedTimetable.js';
import { staleReason } from './swapRequestService.js';

// Shared workflow-status derivation for profiles, directories, summaries and #122. Statuses are calculated
// from real records on every call and never stored, so no Advisor can overwrite them.
// This module only reads: it writes nothing, not even EXPIRED for stale swap requests.
//
// Every student has exactly one stage for the active term plus any conditions that hold
// at the same time. Nothing is hidden and no status outranks another; the fixed order
// below is only the order in which statuses are listed.

export const ADVISING_STAGES = Object.freeze(['NOT_STARTED', 'DRAFT', 'REOPENED', 'READY_FOR_STUDENT_REVIEW', 'PROCESSED']);
export const ADVISING_CONDITIONS = Object.freeze(['CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE', 'DEFERRED_TO_NEXT_INSTALLMENT', 'READY_TO_PROCESS']);
export const NORMAL_STAGES = Object.freeze(['SCHEDULE_ASSIGNED', 'NO_SCHEDULE_YET']);
export const NORMAL_CONDITIONS = Object.freeze(['SWAP_REQUEST_OPEN', 'SWAP_COMPLETED', 'SWAP_WITHDRAWN', 'SWAP_EXPIRED']);
export const WORKFLOW_STATUSES = Object.freeze([...ADVISING_STAGES, ...ADVISING_CONDITIONS, ...NORMAL_STAGES, ...NORMAL_CONDITIONS]);
// Processing blockers (#81), including a failed validation of a review-ready schedule.
export const BLOCKING_STEPS = Object.freeze(['CHANGE_REQUEST_PENDING', 'PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE', 'SCHEDULE_INVALID']);

const isAdvising = (student) => student.role === 'advising_student';
const sameId = (first, second) => first != null && second != null && idOf(first) === idOf(second);
const time = (value) => (value ? new Date(value).getTime() : Number.NaN);

// The same active-term query the swap expiry check uses (swapRequestService.findStaleOpenRequests).
export async function readActiveTerm() {
  return AcademicTerm.findOne({ isActive: true, isArchived: { $ne: true } })
    .select('_id name scheduleSwapEnd termStart termEnd isArchived').lean();
}

const emptyBundle = () => ({
  assignments: [], draft: null, latestActivity: null, slotChanges: [], removals: [],
  extraHours: [], ownSwaps: [], completedSwaps: [], exitExams: [], validation: null,
});

// Reads every record the statuses depend on for these students, in batches. Term-scoped
// records come from the active term only; assignments come from every term so the latest
// one can be reported separately. Returns Map<studentId, bundle>.
export async function loadWorkflowRecords(students, activeTerm, { exitExams: existingExams } = {}) {
  const bundles = new Map(students.map((student) => [idOf(student), emptyBundle()]));
  const bundleOf = (studentId) => bundles.get(idOf(studentId));
  const allIds = students.map((student) => student._id);
  const advisingIds = students.filter(isAdvising).map((student) => student._id);
  const normalIds = students.filter((student) => !isAdvising(student)).map((student) => student._id);
  const termId = activeTerm?._id ?? null;
  const inTerm = (ids) => Boolean(termId) && ids.length > 0;

  const [assignments, drafts, slotChanges, removals, extraHours, swaps, exitExams] = await Promise.all([
    allIds.length
      ? StudentSchedule.find({ student: { $in: allIds } })
        .select('_id student academicTerm major semesterNumber groupNumber tutorialNumber updatedAt')
        .populate('academicTerm', 'name').sort({ updatedAt: -1 }).lean()
      : [],
    inTerm(advisingIds)
      ? DraftSchedule.find({ student: { $in: advisingIds }, academicTerm: termId })
        .select('_id student academicTerm advisor semesterNumber status revision selectedMeetings mandatoryOfferingIds nonMandatoryOfferingIds bachelorProject updatedAt').lean()
      : [],
    inTerm(advisingIds)
      ? SlotChangeRequest.find({ student: { $in: advisingIds }, academicTerm: termId, status: 'PENDING' })
        .select('_id student course componentType status submittedAt updatedAt')
        .populate('course', 'code name').lean()
      : [],
    inTerm(advisingIds)
      ? MandatoryCourseRemovalRequest.find({ student: { $in: advisingIds }, academicTerm: termId, status: 'PENDING' })
        .select('_id student course status createdAt updatedAt')
        .populate('course', 'code name').lean()
      : [],
    inTerm(advisingIds)
      ? ExtraHoursRequest.find({ student: { $in: advisingIds }, academicTerm: termId, status: { $in: ['PENDING', 'APPROVED'] } })
        .select('_id student status totalHours isPaid hoursActivated cancellation decidedAt createdAt updatedAt').lean()
      : [],
    inTerm(normalIds)
      ? SwapRequest.find({ academicTerm: termId, $or: [{ student: { $in: normalIds } }, { 'completion.completedBy': { $in: normalIds } }] })
        .select('_id student academicTerm major semesterNumber originalAssignment preferences status submittedAt closedAt completion createdAt updatedAt')
        .lean()
      : [],
    existingExams ?? (advisingIds.length
      ? ExitExamRequest.find({ student: { $in: advisingIds }, status: 'PENDING' }).select('_id student createdAt updatedAt').lean()
      : []),
  ]);

  const approvedIds = extraHours.filter((request) => request.status === 'APPROVED').map((request) => request._id);
  const [activities, charges] = await Promise.all([
    drafts.length
      ? ScheduleActivity.find({ draft: { $in: drafts.map((draft) => draft._id) } })
        .select('draft action scheduleRevision createdAt').sort({ scheduleRevision: -1, createdAt: -1 }).lean()
      : [],
    approvedIds.length
      ? ExtraHoursCharge.find({ request: { $in: approvedIds } })
        .select('_id request settlementOption settlementStatus updatedAt').lean()
      : [],
  ]);

  for (const assignment of assignments) bundleOf(assignment.student)?.assignments.push(assignment);
  const studentByDraft = new Map();
  for (const draft of drafts) {
    const bundle = bundleOf(draft.student);
    if (!bundle) continue;
    bundle.draft = draft;
    studentByDraft.set(idOf(draft), draft.student);
  }
  // Sorted newest revision first, so the first entry per draft is its latest action.
  for (const activity of activities) {
    const bundle = bundleOf(studentByDraft.get(idOf(activity.draft)));
    if (bundle && !bundle.latestActivity) bundle.latestActivity = activity;
  }
  for (const request of slotChanges) bundleOf(request.student)?.slotChanges.push(request);
  for (const request of removals) bundleOf(request.student)?.removals.push(request);
  for (const request of exitExams) bundleOf(request.student)?.exitExams.push(request);
  const chargeByRequest = new Map(charges.map((charge) => [idOf(charge.request), charge]));
  for (const request of extraHours) {
    bundleOf(request.student)?.extraHours.push({ request, charge: chargeByRequest.get(idOf(request)) ?? null });
  }
  // One request can count for two students: its requester (own) and its completer.
  for (const request of swaps) {
    bundleOf(request.student)?.ownSwaps.push(request);
    if (request.status === 'COMPLETED' && request.completion?.completedBy) {
      bundleOf(request.completion.completedBy)?.completedSwaps.push(request);
    }
  }
  return bundles;
}

// Option A (agreed): a reopened schedule shows REOPENED while its revision still equals the
// revision recorded by its latest REOPENED entry; any later change shows DRAFT. Legacy drafts
// read an absent status as DRAFT and an absent revision as 0, while recorded revisions are at
// least 1, so a draft without matching history is always DRAFT.
export function advisingStage(draft, latestActivity) {
  if (!draft) return 'NOT_STARTED';
  const status = draft.status ?? 'DRAFT';
  if (status === 'PROCESSED') return 'PROCESSED';
  if (status === 'READY_FOR_STUDENT_REVIEW') return 'READY_FOR_STUDENT_REVIEW';
  const revision = Number.isSafeInteger(draft.revision) ? draft.revision : 0;
  return latestActivity?.action === 'REOPENED' && latestActivity.scheduleRevision === revision ? 'REOPENED' : 'DRAFT';
}

// #90: the payment choice is still open when no charge exists yet, or the charge awaits a
// choice, or a gateway attempt failed or was cancelled. A deferral cancelled by staff is final.
// Same statuses as choosableFilter in extraHoursPaymentService.js, which is not imported because
// it loads the payment gateway configuration. An open gateway checkout still awaits the choice.
export function paymentChoiceOpen(charge) {
  if (!charge) return true;
  const status = charge.settlementStatus;
  return status === 'AWAITING_PAYMENT_CHOICE' || status === 'FAILED'
    || (status === 'CANCELLED' && charge.settlementOption !== 'NEXT_INSTALLMENT');
}

export function awaitingPaymentChoice({ request, charge }) {
  return request.status === 'APPROVED' && request.isPaid !== true && request.hoursActivated !== true
    && request.cancellation?.status !== 'APPROVED' && request.cancellation?.status !== 'PENDING'
    && paymentChoiceOpen(charge);
}

export function deferredToNextInstallment({ request, charge }) {
  return request.status === 'APPROVED' && request.hoursActivated === true
    && request.cancellation?.status !== 'APPROVED'
    && charge?.settlementStatus === 'DEFERRED_TO_NEXT_INSTALLMENT';
}

// The status of the student's own swap request. OPEN requests are checked with the existing
// side-effect-free staleReason; a stale one is reported as SWAP_EXPIRED without writing it.
export function ownSwapStatus(request, { activeTerm, liveAssignment, asOf }) {
  if (request.status === 'OPEN') {
    return staleReason(request, { activeTerm, liveAssignment, asOf }) ? 'SWAP_EXPIRED' : 'SWAP_REQUEST_OPEN';
  }
  return { COMPLETED: 'SWAP_COMPLETED', WITHDRAWN: 'SWAP_WITHDRAWN', EXPIRED: 'SWAP_EXPIRED' }[request.status] ?? null;
}

const newestFirst = (first, second) => (time(second.submittedAt) - time(first.submittedAt))
  || (time(second.createdAt) - time(first.createdAt));

const assignmentView = (assignment) => ({
  academicTerm: assignment.academicTerm?._id
    ? { id: idOf(assignment.academicTerm), name: assignment.academicTerm.name ?? null }
    : (assignment.academicTerm ? { id: idOf(assignment.academicTerm), name: null } : null),
  semesterNumber: assignment.semesterNumber ?? null,
  groupNumber: assignment.groupNumber,
  tutorialNumber: assignment.tutorialNumber,
});

// Pure: derives one student's statuses from a bundle read by loadWorkflowRecords.
// Without an active term no stage is claimed (workflowStatuses is []), so "no active term"
// stays distinguishable from NO_SCHEDULE_YET / NOT_STARTED, which need a known term.
export function deriveWorkflowState(student, bundle = emptyBundle(), { activeTerm = null, asOf = new Date() } = {}) {
  const statuses = new Set();
  const used = [student];
  let currentTermAssignment = null;
  let latestAssignment = null;

  if (isAdvising(student)) {
    if (activeTerm) {
      statuses.add(advisingStage(bundle.draft, bundle.latestActivity));
      used.push(bundle.draft, bundle.latestActivity);
      if (bundle.slotChanges.length) statuses.add('CHANGE_REQUEST_PENDING');
      // Q3: pending mandatory-removal and extra-hours (or extra-hours cancellation) requests await an approval.
      const pendingExtraHours = bundle.extraHours.filter(({ request }) =>
        request.status === 'PENDING' || (request.status === 'APPROVED' && request.cancellation?.status === 'PENDING'));
      if (bundle.removals.length || pendingExtraHours.length) statuses.add('PENDING_APPROVAL');
      used.push(...bundle.slotChanges, ...bundle.removals, ...pendingExtraHours.map(({ request }) => request));
      for (const entry of bundle.extraHours) {
        const awaiting = awaitingPaymentChoice(entry);
        const deferred = deferredToNextInstallment(entry);
        if (awaiting) statuses.add('AWAITING_PAYMENT_CHOICE');
        if (deferred) statuses.add('DEFERRED_TO_NEXT_INSTALLMENT');
        used.push(entry.request, entry.charge);
      }
    }
  } else {
    // Assignments are sorted newest update first: the same "latest" rule as #6.
    const latest = bundle.assignments[0] ?? null;
    latestAssignment = latest ? assignmentView(latest) : null;
    used.push(latest);
    if (activeTerm) {
      const current = bundle.assignments.find((assignment) => sameId(assignment.academicTerm, activeTerm)) ?? null;
      currentTermAssignment = current ? { groupNumber: current.groupNumber, tutorialNumber: current.tutorialNumber } : null;
      statuses.add(current ? 'SCHEDULE_ASSIGNED' : 'NO_SCHEDULE_YET');
      used.push(current);
      // The student's own latest request this term, plus every request this student completed.
      const own = [...bundle.ownSwaps].sort(newestFirst)[0] ?? null;
      if (own) {
        const status = ownSwapStatus(own, { activeTerm, liveAssignment: current, asOf });
        if (status) { statuses.add(status); used.push(own); }
      }
      if (bundle.completedSwaps.length) {
        statuses.add('SWAP_COMPLETED');
        used.push(...bundle.completedSwaps);
      }
    }
  }

  const workflowStatuses = WORKFLOW_STATUSES.filter((status) => statuses.has(status));
  const blockingSteps = workflowStatuses.filter((status) => BLOCKING_STEPS.includes(status));
  // Match #81 even for an inconsistent/cancelled charge whose funding is still unresolved.
  if (isAdvising(student) && activeTerm && bundle.extraHours.some(({ request }) =>
    request.status === 'APPROVED' && request.isPaid !== true && request.hoursActivated !== true
    && request.cancellation?.status !== 'APPROVED' && request.cancellation?.status !== 'PENDING')
    && !blockingSteps.includes('AWAITING_PAYMENT_CHOICE')) blockingSteps.push('AWAITING_PAYMENT_CHOICE');
  if (isAdvising(student) && activeTerm && bundle.draft?.status === 'READY_FOR_STUDENT_REVIEW') {
    if (bundle.validation?.valid === false) blockingSteps.push('SCHEDULE_INVALID');
    if (bundle.validation?.valid === true && !blockingSteps.length) workflowStatuses.push('READY_TO_PROCESS');
  }
  const pendingRequestTypes = [];
  if (bundle.slotChanges.length) pendingRequestTypes.push('SLOT_CHANGE');
  if (bundle.removals.length) pendingRequestTypes.push('MANDATORY_COURSE_REMOVAL');
  if (bundle.extraHours.some(({ request }) => request.status === 'PENDING'
    || (request.status === 'APPROVED' && request.cancellation?.status === 'PENDING'))) pendingRequestTypes.push('EXTRA_HOURS');
  if (bundle.exitExams?.length) pendingRequestTypes.push('EXIT_EXAM');
  const times = used.filter(Boolean).map((record) => time(record.updatedAt ?? record.createdAt)).filter(Number.isFinite);
  return {
    workflowStatuses,
    blockingSteps,
    pendingRequestTypes: pendingRequestTypes.length ? pendingRequestTypes : ['NONE'],
    academicTerm: activeTerm ? { id: idOf(activeTerm), name: activeTerm.name } : null,
    validationIssues: bundle.validation?.issues ?? [],
    currentTermAssignment,
    latestAssignment,
    updatedAt: times.length ? new Date(Math.max(...times)) : (student.updatedAt ?? null),
  };
}

// Convenience for callers: reads the active term and every record once, then derives each
// student's state. The records are returned too, so callers (e.g. pending-work items) never
// read them a second time.
export async function readWorkflowStates(students, { asOf = new Date(), exitExams } = {}) {
  students = students.map((student) => student.toObject ? student.toObject() : student);
  const activeTerm = await readActiveTerm();
  const records = await loadWorkflowRecords(students, activeTerm, { exitExams });
  let sharedSeats;
  for (const student of students) {
    const bundle = records.get(idOf(student));
    if (bundle.draft?.status !== 'READY_FOR_STUDENT_REVIEW') continue;
    try {
      const major = student.major?._id ?? student.major;
      if (!student.isActive || !mongoose.isObjectIdOrHexString(major) || !activeTerm?.termStart || activeTerm.isArchived) {
        bundle.validation = { valid: false, issues: [{ code: 'SCHEDULE_CONTEXT_INVALID', message: 'An active student, major and valid academic term are required.' }] };
        continue;
      }
      const context = { student: { ...student, major }, draft: normalizeDraft(bundle.draft), term: activeTerm };
      sharedSeats ??= await readSeatState(activeTerm._id);
      bundle.validation = validateBuilder(context, await readBuilderState(context, null, { seats: sharedSeats }));
    } catch (error) {
      if (!error.status || error.status >= 500) throw error;
      bundle.validation = { valid: false, issues: [{ code: error.code ?? 'SCHEDULE_CONTEXT_INVALID', message: error.message }] };
    }
  }
  const states = new Map(students.map((student) => [
    idOf(student), deriveWorkflowState(student, records.get(idOf(student)), { activeTerm, asOf }),
  ]));
  return { activeTerm, records, states };
}

// Single-student consumers use exactly the same reads and derivation as directories.
export async function readWorkflowState(student, options) {
  const result = await readWorkflowStates([student], options);
  return result.states.get(idOf(student));
}

// Preserve scalar fields for older API consumers; current screens use the complete arrays.
export function workflowResponse(state) {
  return { ...state, workflowStatus: state.workflowStatuses[0] ?? null,
    workflowStatusLabel: state.workflowStatuses[0]?.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()) ?? null,
    blockingStep: state.blockingSteps[0] ?? null, workflowUpdatedAt: state.updatedAt };
}

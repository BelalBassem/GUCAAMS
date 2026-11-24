import User, { STUDENT_ROLES } from '../models/userModel.js';
import AcademicTerm from '../models/termModel.js';
import StudentSchedule from '../models/studentScheduleModel.js';
import SlotChangeRequest from '../models/slotChangeRequestModel.js';
import MandatoryCourseRemovalRequest from '../models/mandatoryCourseRemovalRequestModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import SwapRequest from '../models/swapRequestModel.js';
import ExitExamRequest from '../models/exitExamRequestModel.js';
import GraduationPlan from '../models/graduationPlanModel.js';
import { idOf } from '../config/generatedTimetable.js';
import { readWorkflowStates, awaitingPaymentChoice, ownSwapStatus } from './workflowStatusService.js';

// #122 Coordinator pending-work dashboard: every student's derived workflow statuses and
// blocking steps, plus every request awaiting action, with the fields needed to group by
// student type, request type and Advisor. Read-only: nothing is written, including stale swaps.
//
// Workflow records come from workflowStatusService and are never read twice. The only
// extra reads are students, terms, exit exams, graduation plans, and requests the workflow
// loader does not read: active-term requests of students outside the loaded set, and
// earlier-term requests that can still be acted on. Requests of deleted or non-student
// accounts are reported in unlinkedItems instead of being lost.
//
// Statuses and blocking steps stay active-term only (as #81 processing blockers do).
// Earlier-term items (dashboard policy, Commit 6):
// - Pending slot changes, mandatory removals and extra-hours requests from inactive,
//   non-archived terms are listed. Archived-term ones are not, even though the backend still
//   lets staff reject a removal or an extra-hours request there; archived terms are treated as
//   closed. Requests whose term record no longer exists are not listed (no decision applies).
// - Unsettled payment choices are listed from every earlier term, archived or deleted
//   included, because the payment endpoints accept them (no term check). Whether archived-term
//   payments and deferrals of old terms to an already-past installment are intended is open
//   with Mariam and Belal.
// - Earlier-term swap requests are never listed: they can no longer be completed.

export const PENDING_ITEM_TYPES = Object.freeze([
  'SLOT_CHANGE', 'MANDATORY_REMOVAL', 'EXTRA_HOURS', 'EXTRA_HOURS_PAYMENT', 'EXIT_EXAM', 'GRADUATION_PLAN', 'SWAP_REQUEST',
]);
export const ACTION_BY = Object.freeze({
  SLOT_CHANGE: 'ADVISOR_OR_COORDINATOR', // #48: the assigned Advisor or a Coordinator decides
  MANDATORY_REMOVAL: 'COORDINATOR', // #69
  EXTRA_HOURS: 'COORDINATOR', // #87
  EXTRA_HOURS_PAYMENT: 'STUDENT', // #90: the student chooses how to settle
  EXIT_EXAM: 'COORDINATOR', // #109
  GRADUATION_PLAN: 'COORDINATOR', // #113
  SWAP_REQUEST: 'OTHER_STUDENTS', // #37: an eligible student completes it
});
export const UNLINKED_REASONS = Object.freeze(['STUDENT_NOT_FOUND', 'NOT_A_STUDENT_ACCOUNT']);

const person = (user) => (user?._id ? { id: idOf(user), fullName: user.fullName ?? null, email: user.email ?? null } : null);
const courseView = (course) => (course?._id ? { id: idOf(course), code: course.code ?? null, name: course.name ?? null } : null);
const studentTypeOf = (student) => (student.role === 'advising_student' ? 'ADVISING' : 'NORMAL');
const accountStatusOf = (student) => (student.isActive ? 'ACTIVE' : 'INACTIVE'); // same rule as #6
const advisorOf = (student) => (student.role === 'advising_student' ? person(student.assignedAdvisor) : null);
const currentAssignment = (assignments, activeTerm) => (activeTerm
  ? assignments.find((row) => idOf(row.academicTerm) === idOf(activeTerm)) ?? null : null);

// termRef keeps the request's real term reference until it is resolved to { id, name }.
function candidate(type, record, extra = {}) {
  return {
    id: idOf(record), type, status: record.status ?? null, settlementStatus: null, actionBy: ACTION_BY[type],
    studentRef: record.student ?? null, termRef: record.academicTerm ?? null, course: null, componentType: null,
    totalHours: null, planId: null, submittedAt: null, ...extra,
  };
}

const slotChangeItem = (row) => candidate('SLOT_CHANGE', row, {
  course: courseView(row.course), componentType: row.componentType ?? null, submittedAt: row.submittedAt ?? null,
});
const removalItem = (row) => candidate('MANDATORY_REMOVAL', row, { course: courseView(row.course), submittedAt: row.createdAt ?? null });
const extraHoursItem = (row) => candidate('EXTRA_HOURS', row, { totalHours: row.totalHours ?? null, submittedAt: row.createdAt ?? null });
// The request keeps its real status (APPROVED); the settlement status comes from the charge,
// or AWAITING_PAYMENT_CHOICE when no charge exists yet (as Mariam's toChargeView reports it).
const paymentItem = ({ request, charge }) => candidate('EXTRA_HOURS_PAYMENT', request, {
  settlementStatus: charge?.settlementStatus ?? 'AWAITING_PAYMENT_CHOICE',
  totalHours: request.totalHours ?? null, submittedAt: request.createdAt ?? null,
});
const swapItem = (row) => candidate('SWAP_REQUEST', row, { submittedAt: row.submittedAt ?? null });

// Items for one set of term requests. Payment items use the same rule as the
// AWAITING_PAYMENT_CHOICE status, and swap items the same rule as SWAP_REQUEST_OPEN.
function termItems({ slotChanges = [], removals = [], extraHours = [], swaps = [] }, { activeTerm, asOf }) {
  const items = [...slotChanges.map(slotChangeItem), ...removals.map(removalItem)];
  for (const entry of extraHours) {
    if (entry.request.status === 'PENDING'
      || (entry.request.status === 'APPROVED' && entry.request.cancellation?.status === 'PENDING')) {
      items.push(extraHoursItem(entry.request));
    }
    if (awaitingPaymentChoice(entry)) items.push(paymentItem(entry));
  }
  for (const { request, liveAssignment } of swaps) {
    if (request.status === 'OPEN' && ownSwapStatus(request, { activeTerm, liveAssignment, asOf }) === 'SWAP_REQUEST_OPEN') {
      items.push(swapItem(request));
    }
  }
  return items;
}

const time = (value) => (value ? new Date(value).getTime() : Number.POSITIVE_INFINITY);
const byOldest = (first, second) => (time(first.submittedAt) - time(second.submittedAt))
  || first.type.localeCompare(second.type) || first.id.localeCompare(second.id);
const byName = (first, second) => String(first.fullName ?? '').localeCompare(String(second.fullName ?? ''))
  || String(first.studentId ?? '').localeCompare(String(second.studentId ?? '')) || first.id.localeCompare(second.id);

// Pure: builds the dashboard from already-read data.
//   students: lean student accounts (assignedAdvisor populated)
//   workflow: the result of readWorkflowStates for those students
//   extras:   { exitExams, plans, otherTermRecords, terms, accountRoles } read by readPendingWork;
//             otherTermRecords are the term requests the workflow loader did not read.
export function buildPendingWork(students, workflow, extras = {}, { asOf = new Date() } = {}) {
  const { activeTerm = null, records = new Map(), states = new Map() } = workflow;
  const { exitExams = [], plans = [], otherTermRecords = {}, terms = [], accountRoles = new Map() } = extras;
  const studentById = new Map(students.map((student) => [idOf(student), student]));
  const termById = new Map([...terms, ...(activeTerm ? [activeTerm] : [])].map((term) => [idOf(term), term]));
  // A deleted term keeps its real id with no invented name; requests without a term get null.
  const termView = (ref) => {
    if (ref == null) return null;
    const term = termById.get(idOf(ref));
    return { id: idOf(ref), name: term?.name ?? null };
  };

  const candidates = [];
  for (const student of students) {
    const bundle = records.get(idOf(student));
    if (!bundle) continue;
    const liveAssignment = currentAssignment(bundle.assignments, activeTerm);
    // The loader reads only active-term records, so their term is the active term.
    candidates.push(...termItems({
      slotChanges: bundle.slotChanges, removals: bundle.removals, extraHours: bundle.extraHours,
      swaps: bundle.ownSwaps.map((request) => ({ request, liveAssignment })),
    }, { activeTerm, asOf }).map((item) => ({ ...item, termRef: activeTerm?._id ?? item.termRef })));
  }
  candidates.push(...termItems(otherTermRecords, { activeTerm, asOf }));

  const planByStudent = new Map(plans.map((plan) => [idOf(plan.student), plan]));
  for (const exam of exitExams) {
    candidates.push(candidate('EXIT_EXAM', exam, {
      course: courseView(exam.course), submittedAt: exam.createdAt ?? null, termRef: null,
      planId: planByStudent.has(idOf(exam.student)) ? idOf(planByStudent.get(idOf(exam.student))) : null,
    }));
  }
  for (const plan of plans.filter((row) => row.status === 'SUBMITTED')) {
    candidates.push(candidate('GRADUATION_PLAN', plan, { planId: idOf(plan), termRef: null, submittedAt: plan.submittedAt ?? plan.updatedAt ?? null }));
  }

  // Every candidate is kept: linked to its student, or reported as unlinked with the real
  // account reference and why it could not be linked. No student details are invented.
  const items = [];
  const unlinkedItems = [];
  for (const { studentRef, termRef, ...item } of candidates) {
    const academicTerm = termView(termRef);
    const student = studentRef == null ? null : studentById.get(idOf(studentRef));
    if (student) {
      items.push({
        ...item,
        academicTerm,
        student: { id: idOf(student), fullName: student.fullName ?? null, studentId: student.studentId ?? null,
          studentType: studentTypeOf(student), accountStatus: accountStatusOf(student) },
        advisor: advisorOf(student),
      });
    } else {
      const accountId = studentRef == null ? null : idOf(studentRef);
      unlinkedItems.push({
        ...item, academicTerm, student: null, advisor: null, studentAccountId: accountId,
        unlinkedReason: accountId && accountRoles.has(accountId) ? 'NOT_A_STUDENT_ACCOUNT' : 'STUDENT_NOT_FOUND',
      });
    }
  }

  const rows = students.map((student) => {
    const state = states.get(idOf(student)) ?? {};
    return {
      id: idOf(student), fullName: student.fullName ?? null, studentId: student.studentId ?? null,
      studentType: studentTypeOf(student), accountStatus: accountStatusOf(student), advisor: advisorOf(student),
      workflowStatuses: state.workflowStatuses ?? [], blockingSteps: state.blockingSteps ?? [],
      currentTermAssignment: state.currentTermAssignment ?? null, latestAssignment: state.latestAssignment ?? null,
      updatedAt: state.updatedAt ?? student.updatedAt ?? null,
    };
  });

  return {
    academicTerm: activeTerm ? { id: idOf(activeTerm), name: activeTerm.name ?? null } : null,
    generatedAt: asOf,
    students: rows.sort(byName),
    items: items.sort(byOldest),
    unlinkedItems: unlinkedItems.sort(byOldest),
  };
}

// Reads everything the dashboard needs, then builds it. Every query is a lean find.
export async function readPendingWork({ asOf = new Date() } = {}) {
  const students = await User.find({ role: { $in: STUDENT_ROLES } })
    .select('fullName studentId role isActive major currentSemester gpa assignedAdvisor updatedAt')
    .populate('assignedAdvisor', 'fullName email').lean();
  const pendingExitExams = await ExitExamRequest.find({ status: 'PENDING' })
    .select('_id student course status createdAt updatedAt').populate('course', 'code name').lean();
  const workflow = await readWorkflowStates(students, { asOf, exitExams: pendingExitExams });
  const termId = workflow.activeTerm?._id ?? null;
  const advisingIds = students.filter((student) => student.role === 'advising_student').map((student) => student._id);
  const normalIds = students.filter((student) => student.role !== 'advising_student').map((student) => student._id);

  // Term names and archive flags. Earlier terms that are not archived can still receive staff decisions.
  const terms = await AcademicTerm.find({}).select('_id name isArchived').lean();
  const openEarlierTermIds = terms.filter((term) => term.isArchived !== true && (!termId || idOf(term) !== idOf(termId)))
    .map((term) => term._id);
  // Unsettled payment choices from every term except the active one (which the loader covers).
  const earlierPayments = { status: 'APPROVED', isPaid: { $ne: true }, hoursActivated: { $ne: true },
    ...(termId ? { academicTerm: { $ne: termId } } : {}) };

  // Requests the workflow loader did not read. The active-term queries take the students
  // outside the loaded set; the earlier-term queries never include the active term. Both are
  // disjoint from the loader's reads, so nothing is read twice.
  const [exitExams, slotChanges, removals, extraHours, swaps, earlierSlotChanges, earlierRemovals, earlierExtraHours] = await Promise.all([
    pendingExitExams,
    termId
      ? SlotChangeRequest.find({ academicTerm: termId, status: 'PENDING', student: { $nin: advisingIds } })
        .select('_id student academicTerm course componentType status submittedAt').populate('course', 'code name').lean()
      : [],
    termId
      ? MandatoryCourseRemovalRequest.find({ academicTerm: termId, status: 'PENDING', student: { $nin: advisingIds } })
        .select('_id student academicTerm course status createdAt').populate('course', 'code name').lean()
      : [],
    termId
      ? ExtraHoursRequest.find({ academicTerm: termId, status: { $in: ['PENDING', 'APPROVED'] }, student: { $nin: advisingIds } })
        .select('_id student academicTerm status totalHours isPaid hoursActivated cancellation createdAt').lean()
      : [],
    termId
      ? SwapRequest.find({ academicTerm: termId, status: 'OPEN', student: { $nin: normalIds } })
        .select('_id student academicTerm major semesterNumber originalAssignment preferences status submittedAt').lean()
      : [],
    openEarlierTermIds.length
      ? SlotChangeRequest.find({ academicTerm: { $in: openEarlierTermIds }, status: 'PENDING' })
        .select('_id student academicTerm course componentType status submittedAt').populate('course', 'code name').lean()
      : [],
    openEarlierTermIds.length
      ? MandatoryCourseRemovalRequest.find({ academicTerm: { $in: openEarlierTermIds }, status: 'PENDING' })
        .select('_id student academicTerm course status createdAt').populate('course', 'code name').lean()
      : [],
    ExtraHoursRequest.find({ $or: [
      ...(openEarlierTermIds.length ? [{ academicTerm: { $in: openEarlierTermIds }, status: 'PENDING' }] : []),
      earlierPayments,
    ] }).select('_id student academicTerm status totalHours isPaid hoursActivated cancellation createdAt').lean(),
  ]);

  const allExtraHours = [...extraHours, ...earlierExtraHours];
  const examStudentIds = exitExams.map((exam) => exam.student);
  const approvedIds = allExtraHours.filter((request) => request.status === 'APPROVED').map((request) => request._id);
  const swapStudentIds = swaps.map((request) => request.student);
  const [plans, charges, swapAssignments] = await Promise.all([
    GraduationPlan.find({ $or: [{ status: 'SUBMITTED' }, ...(examStudentIds.length ? [{ student: { $in: examStudentIds } }] : [])] })
      .select('_id student status submittedAt updatedAt').lean(),
    approvedIds.length
      ? ExtraHoursCharge.find({ request: { $in: approvedIds } }).select('_id request settlementOption settlementStatus').lean()
      : [],
    swapStudentIds.length
      ? StudentSchedule.find({ student: { $in: swapStudentIds }, academicTerm: termId })
        .select('_id student academicTerm major semesterNumber groupNumber tutorialNumber').lean()
      : [],
  ]);

  // Each charge belongs to exactly one request (unique request index), matched by id.
  const chargeByRequest = new Map(charges.map((charge) => [idOf(charge.request), charge]));
  const assignmentByStudent = new Map(swapAssignments.map((row) => [idOf(row.student), row]));
  const otherTermRecords = {
    slotChanges: [...slotChanges, ...earlierSlotChanges],
    removals: [...removals, ...earlierRemovals],
    extraHours: allExtraHours.map((request) => ({ request, charge: chargeByRequest.get(idOf(request)) ?? null })),
    swaps: swaps.map((request) => ({ request, liveAssignment: assignmentByStudent.get(idOf(request.student)) ?? null })),
  };

  // For references that are not loaded students: does the account exist under another role?
  const known = new Set(students.map((student) => idOf(student)));
  const unknownIds = [...new Set([
    ...exitExams, ...plans, ...otherTermRecords.slotChanges, ...otherTermRecords.removals, ...allExtraHours, ...swaps,
  ].map((row) => row.student).filter((id) => id != null && !known.has(idOf(id))).map(idOf))];
  const accounts = unknownIds.length ? await User.find({ _id: { $in: unknownIds } }).select('_id role').lean() : [];
  const accountRoles = new Map(accounts.map((account) => [idOf(account), account.role]));

  return buildPendingWork(students, workflow, { exitExams, plans, otherTermRecords, terms, accountRoles }, { asOf });
}

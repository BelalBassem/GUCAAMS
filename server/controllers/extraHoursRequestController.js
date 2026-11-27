import Joi from 'joi';
import mongoose from 'mongoose';
import Extra, { EXTRA_HOURS_CANCELLATION_STATUSES, EXTRA_HOURS_REQUEST_STATUSES } from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import CourseOffering from '../models/courseOfferingModel.js';
import DraftSchedule from '../models/draftScheduleModel.js';
import AcademicTerm from '../models/termModel.js';
import { settlementBlockOf, settlementOf } from '../config/extraHoursSettlement.js';
import User from '../models/userModel.js';
import { readBuilderContext, readBuilderState, releaseRemovedCourse, advisingError } from './advisingScheduleService.js';
import { creditSummary } from '../config/advisingEligibility.js';
import { bachelorEligibility } from '../config/bachelorEligibility.js';
import { BACHELOR_HOUR_LIMIT, bachelorCourseCategory, bachelorCourseIssue } from '../config/bachelorProject.js';
import { EXTRA_PRICES, isActivated, isCancelledExtraHours } from '../config/extraHours.js';
import { cancelDeferredCharge, openCheckout, refundCharge } from './extraHoursPaymentService.js';
import { idOf } from '../config/generatedTimetable.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import {
  notifyCoordinators, notifyExtraHoursCancellationDecision, notifyExtraHoursDecision,
  notifyExtraHoursDeferredCancelled, notifyExtraHoursRefunded,
} from '../config/notifications.js';

const objectId = Joi.string().hex().length(24);
const createSchema = Joi.object({ courses: Joi.array().min(1).max(30).unique('courseId').items(Joi.object({
  courseId: objectId.required(), hours: Joi.number().integer().min(1).max(34).required(),
}).unknown(false)).required(), note: Joi.string().trim().max(1000).allow('').default('') }).unknown(false).required();
const noteSchema = Joi.object({ note: Joi.string().trim().min(1).max(1000).required() }).unknown(false).required();
const cancellationRequestSchema = Joi.object({ reason: Joi.string().trim().min(1).max(1000).required() }).unknown(false).required();
// #84-#86 Coordinator queue: status is the Coordinator decision; search matches student IDs (#85);
// advisorId is the requesting Advisor; settlement filters follow settlementOf() (#86).
export const SETTLEMENT_OPTIONS = ['PAY_NOW', 'NEXT_INSTALLMENT'];
export const SETTLEMENT_STATUSES = ['AWAITING_PAYMENT_CHOICE', 'PAID', 'DEFERRED_TO_NEXT_INSTALLMENT', 'FAILED', 'CANCELLED', 'REFUNDED'];
const listSchema = Joi.object({ status: Joi.string().uppercase().valid(...EXTRA_HOURS_REQUEST_STATUSES).allow(''),
  cancellationStatus: Joi.string().trim().uppercase().valid(...EXTRA_HOURS_CANCELLATION_STATUSES).allow(''),
  search: Joi.string().trim().max(50).allow(''), advisorId: objectId.allow(''),
  settlementOption: Joi.string().trim().uppercase().valid(...SETTLEMENT_OPTIONS).allow(''),
  settlementStatus: Joi.string().trim().uppercase().valid(...SETTLEMENT_STATUSES).allow(''),
  page: Joi.number().integer().min(1).max(1000000).default(1), limit: Joi.number().integer().min(1).max(100).default(25),
}).unknown(false);
const references = [{ path: 'student', select: 'fullName studentId email' }, { path: 'requestedBy', select: 'fullName email' },
  { path: 'academicTerm', select: 'name' }, { path: 'decidedBy', select: 'fullName role' },
  { path: 'withdrawnBy', select: 'fullName' }];
function validate(schema, input) {
  const { error, value } = schema.validate(input);
  if (error) throw advisingError(400, 'INVALID_REQUEST', error.details[0].message);
  return value;
}
const validId = (id) => { if (!mongoose.isObjectIdOrHexString(id)) throw advisingError(400, 'INVALID_ID', 'Invalid request or draft ID'); };
const endpoint = (fn) => async (req, res, next) => {
  try { return await fn(req, res); }
  catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'An extra-hours request is already pending for this student and term.', code: 'EXTRA_HOURS_PENDING' });
    if (error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
};
const quoteKey = (courses) => JSON.stringify(courses.map((row) => ({ courseId: idOf(row.courseId), offeringId: idOf(row.offeringId),
  creditHours: row.creditHours, hours: row.hours, repeated: row.repeated, pricePerHour: row.pricePerHour, subtotal: row.subtotal })).sort((a, b) => a.courseId.localeCompare(b.courseId)));
export { settlementOf };

export async function extraHoursOptions(draftId, actor, session = null) {
  const context = await readBuilderContext(draftId, actor, session);
  const state = await readBuilderState(context, session);
  const { draft, student, term } = context;
  const approvedRows = await Extra.find({ student: draft.student, academicTerm: draft.academicTerm, status: 'APPROVED' }).session(session).lean();
  const approved = approvedRows.filter((row) => !isCancelledExtraHours(row));
  const pending = await Extra.findOne({ student: draft.student, academicTerm: draft.academicTerm, status: 'PENDING' }).session(session).lean();
  const credit = creditSummary(draft, student, state.seats.offerings, state.extraFunding);
  const probation = Number(student.gpa) >= 3.7;
  const graduatingWithinOneYear = student.graduatingWithinOneYear === true;
  // In a bachelor term these hours fund the accompanying courses themselves.
  const maximumIncrease = credit.standard === null || probation ? 0 : draft.bachelorProject
    ? BACHELOR_HOUR_LIMIT : Math.max(0, Math.min(34 - credit.standard, graduatingWithinOneYear ? 34 : 3));
  const approvedHours = approved.reduce((sum, row) => sum + row.totalHours, 0);
  const reservedByCourse = new Map();
  for (const request of approved) for (const row of request.courses) reservedByCourse.set(idOf(row.courseId), (reservedByCourse.get(idOf(row.courseId)) ?? 0) + row.hours);
  const bachelorCourses = new Map();
  const bachelorEligible = !draft.bachelorProject
    || bachelorEligibility(state.academic.courses, state.academic.records, student.major).eligible;
  if (draft.bachelorProject) {
    const selected = new Set([...(draft.mandatoryOfferingIds ?? []), ...(draft.nonMandatoryOfferingIds ?? []),
      ...(draft.selectedMeetings ?? []).map(({ offeringId }) => offeringId)].map(idOf));
    const reserved = new Set(approved.flatMap(({ courses }) => courses.map(({ offeringId }) => idOf(offeringId))));
    for (const offering of state.seats.offerings) {
      if (offering.course && (selected.has(idOf(offering)) || reserved.has(idOf(offering)))) {
        bachelorCourses.set(idOf(offering.course), offering.course);
      }
    }
  }
  const courses = [...state.options.mandatory, ...state.options.nonMandatory, ...state.options.elective].flatMap((course) => {
    const catalogueCourse = state.academic.courses.find((row) => idOf(row) === course.courseId);
    if (draft.bachelorProject && (!catalogueCourse || !bachelorCourseCategory(catalogueCourse))) return [];
    const repeated = state.academic.rawRecords.some((record) => idOf(record.course) === course.courseId
      && new Date(record.term?.termStart).getTime() < new Date(term.termStart).getTime());
    return { ...course, repeated, pricePerHour: repeated ? EXTRA_PRICES.REPEATED : EXTRA_PRICES.NEW,
      alreadyApprovedHours: reservedByCourse.get(course.courseId) ?? 0,
      maxHours: Math.max(0, Math.min(course.creditHours - (reservedByCourse.get(course.courseId) ?? 0), maximumIncrease - approvedHours)) };
  });
  const reason = term.isArchived ? 'The draft term is archived.' : !['DRAFT', 'READY_FOR_STUDENT_REVIEW'].includes(draft.status) ? 'The schedule is not editable.'
    : !bachelorEligible ? 'The student no longer meets the bachelor-project eligibility rules.'
    : credit.standard === null ? 'The credit allowance for semesters 1–2 is not configured.'
      : probation ? 'Students on probation cannot receive extra hours.' : maximumIncrease <= approvedHours ? 'No further extra hours are permitted for this term.'
        : pending ? 'An extra-hours request is already pending for this student and term.' : null;
  return { context, state, bachelorCourses, public: { courses, probation, graduatingWithinOneYear, standardAllowance: credit.standard,
    maximumIncrease, approvedHours, remainingRequestableHours: Math.max(0, maximumIncrease - approvedHours),
    pendingRequestId: pending?._id ?? null, canRequest: !reason, reason, prices: EXTRA_PRICES, academicTerm: { id: term._id, name: term.name } } };
}

export async function quoteExtraHours(draftId, actor, body, session = null, { deciding = false } = {}) {
  const result = await extraHoursOptions(draftId, actor, session);
  const options = result.public;
  if (options.reason && !(deciding && options.pendingRequestId && options.reason.startsWith('An extra-hours request'))) {
    throw advisingError(409, options.probation ? 'PROBATION_NOT_ALLOWED' : 'EXTRA_HOURS_UNAVAILABLE', options.reason);
  }
  const courses = body.courses.map((line) => {
    const course = options.courses.find((row) => row.courseId === line.courseId);
    if (!course) throw advisingError(409, 'COURSE_INELIGIBLE', 'Every requested course must be eligible and published for this draft term.');
    if (line.hours > course.maxHours) throw advisingError(409, 'EXTRA_HOURS_LIMIT', `${course.code}: the requested hours exceed the remaining course or term allowance.`);
    if (result.context.draft.bachelorProject && line.hours !== course.creditHours - course.alreadyApprovedHours) {
      throw advisingError(409, 'BACHELOR_COURSE_HOURS', 'Request all remaining hours for each accompanying course.');
    }
    return { courseId: course.courseId, offeringId: course.offeringId, code: course.code, name: course.name,
      creditHours: course.creditHours, hours: line.hours, repeated: course.repeated, pricePerHour: course.pricePerHour, subtotal: line.hours * course.pricePerHour };
  });
  const totalHours = courses.reduce((sum, row) => sum + row.hours, 0);
  if (result.context.draft.bachelorProject) {
    for (const { courseId } of courses) {
      result.bachelorCourses.set(courseId, result.state.academic.courses.find((course) => idOf(course) === courseId));
    }
    const issue = bachelorCourseIssue([...result.bachelorCourses.values()]);
    if (issue) throw advisingError(409, 'BACHELOR_COURSE_LIMIT', issue);
  }
  if (totalHours > options.remainingRequestableHours) throw advisingError(409, 'EXTRA_HOURS_LIMIT', 'The cumulative extra-hours limit would be exceeded.');
  return { ...result, courses, totalHours, totalCost: courses.reduce((sum, row) => sum + row.subtotal, 0) };
}

async function chargesFor(rows) {
  const ids = rows.filter((row) => row.status === 'APPROVED').map((row) => row._id);
  const charges = ids.length ? await ExtraHoursCharge.find({ request: { $in: ids } }).lean() : [];
  return new Map(charges.map((charge) => [idOf(charge.request), charge]));
}

export async function listFilter({ status, cancellationStatus, search, advisorId, settlementOption, settlementStatus }) {
  const and = [];
  if (status) and.push({ status });
  if (cancellationStatus) and.push({ 'cancellation.status': cancellationStatus });
  if (advisorId) and.push({ requestedBy: new mongoose.Types.ObjectId(advisorId) });
  if (search) {
    // #85: student ID, literal and case-insensitive (partial IDs such as "61-12" match).
    const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    and.push({ student: { $in: await User.distinct('_id', { studentId: pattern }) } });
  }
  if (settlementOption || settlementStatus) {
    // Resolve only candidate identities and their charges, before pagination and
    // count. This also handles approved requests whose charge does not exist yet.
    const candidates = await Extra.find(and.length ? { $and: and } : {})
      .select('_id status isPaid cancellation').lean();
    const charges = await chargesFor(candidates);
    const ids = candidates.filter((row) => {
      const settlement = settlementOf(row, charges.get(idOf(row)));
      return (!settlementOption || settlement.settlementOption === settlementOption)
        && (!settlementStatus || settlement.settlementStatus === settlementStatus);
    }).map((row) => row._id);
    and.push({ _id: { $in: ids } });
  }
  // A single condition stays a plain filter; several are combined with $and.
  return and.length > 1 ? { $and: and } : (and[0] ?? {});
}
const actorSnapshot = (user) => ({
  user: user._id,
  fullName: user.fullName ?? null,
  email: user.email ?? null,
  role: user.role ?? null,
});
const serializeCancellationActor = (actor) => (actor ? {
  id: actor.user ?? actor.id ?? null,
  fullName: actor.fullName ?? null,
  email: actor.email ?? null,
  role: actor.role ?? null,
} : null);
const serializeCancellation = (entry) => (entry ? {
  status: entry.status,
  reason: entry.reason,
  requestedBy: serializeCancellationActor(entry.requestedBy),
  requestedAt: entry.requestedAt ?? null,
  responseNote: entry.responseNote ?? null,
  decidedBy: serializeCancellationActor(entry.decidedBy),
  decidedAt: entry.decidedAt ?? null,
} : null);
function serialize(row, charge = null) {
  const person = (value) => value && { id: value._id, fullName: value.fullName, email: value.email, studentId: value.studentId };
  const canReverse = row.status === 'APPROVED' && row.cancellation?.status === 'APPROVED';
  return { id: row._id, draftId: row.draft, student: person(row.student), advisor: person(row.requestedBy),
    academicTerm: row.academicTerm && { id: row.academicTerm._id, name: row.academicTerm.name },
    semesterNumber: row.semesterNumber, courses: row.courses, totalHours: row.totalHours, totalCost: row.totalCost,
    status: row.status, note: row.note, isPaid: row.isPaid === true, paidAt: row.paidAt ?? null, paymentReference: row.paymentReference ?? null,
    ...settlementOf(row, charge),
    financialReversalAction: canReverse
      ? { PAID: 'refund', DEFERRED_TO_NEXT_INSTALLMENT: 'cancel-deferred-charge' }[charge?.settlementStatus] ?? null
      : null,
    settlementBlock: settlementBlockOf(row, charge),
    financialReviewAttempts: (charge?.attempts ?? []).filter((attempt) => attempt.requiresFinancialReview === true)
      .map(({ reference, gatewayTransactionId, completedAt }) => ({ reference, gatewayTransactionId, completedAt })),
    paymentMethod: charge?.paymentMethod ?? null,
    transactionReference: charge?.transactionReference ?? row.paymentReference ?? null,
    deferredChargeReference: charge?.deferredChargeReference ?? null,
    installment: charge?.installment?.label ?? null, receiptId: charge?.receipt?.number ?? null,
    settledAt: charge?.settledAt ?? null, hoursActivated: isActivated(row),
    graduatingWithinOneYear: row.graduatingWithinOneYear === true, submittedAt: row.createdAt,
    decision: row.decidedAt ? { note: row.responseNote, decidedAt: row.decidedAt, decidedBy: person(row.decidedBy) } : null,
    withdrawnBy: person(row.withdrawnBy) ?? null, withdrawnAt: row.withdrawnAt ?? null,
    cancellation: serializeCancellation(row.cancellation ?? null),
    cancellationHistory: (row.cancellationHistory ?? []).map(serializeCancellation) };
}
async function readDetail(id, actor) {
  const raw = await Extra.findById(id).lean();
  if (!raw) throw advisingError(404, 'EXTRA_HOURS_NOT_FOUND', 'Extra-hours request not found');
  if (actor.role === 'advising_student') {
    if (idOf(raw.student) !== idOf(actor)) throw advisingError(404, 'EXTRA_HOURS_NOT_FOUND', 'Extra-hours request not found');
  } else if (actor.role !== 'coordinator') {
    await readBuilderContext(raw.draft, actor);
  }
  const populated = await Extra.findById(id).populate(references).lean();
  const charges = await chargesFor([populated]);
  const dto = serialize(populated, charges.get(idOf(populated)));
  if (raw.status === 'PENDING' && actor.role !== 'advising_student') {
    try {
      const quote = await quoteExtraHours(raw.draft, actor, { courses: raw.courses.map((row) => ({ courseId: idOf(row.courseId), hours: row.hours })) }, null, { deciding: true });
      dto.canApprove = quoteKey(quote.courses) === quoteKey(raw.courses);
      dto.approvalIssue = dto.canApprove ? null : 'The course hours or price changed. Reject this request and ask the Advisor to submit a new quote.';
      dto.eligibility = { eligible: dto.canApprove, probation: quote.public.probation,
        graduatingWithinOneYear: quote.public.graduatingWithinOneYear, standardAllowance: quote.public.standardAllowance,
        maximumIncrease: quote.public.maximumIncrease, approvedHours: quote.public.approvedHours,
        remainingRequestableHours: quote.public.remainingRequestableHours, quoteMatches: dto.canApprove };
    } catch (error) { if (!error.status) throw error; dto.canApprove = false; dto.approvalIssue = error.message; }
  }
  return dto;
}

export const getExtraHoursOptions = endpoint(async (req, res) => {
  validId(req.params.draftId);
  const { context: { draft }, public: options } = await extraHoursOptions(req.params.draftId, req.user);
  const selectedOfferings = new Set([...(draft.mandatoryOfferingIds ?? []), ...(draft.nonMandatoryOfferingIds ?? []),
    ...(draft.selectedMeetings ?? []).map((meeting) => meeting.offeringId)].map(idOf));
  // Filter form choices only; existing requests still use the full eligible
  // pool when quoted or reviewed after the Advisor changes the timetable.
  res.json({ ...options, courses: options.courses.filter((course) => !selectedOfferings.has(course.offeringId)) });
});
export const createExtraHoursRequest = endpoint(async (req, res) => {
  validId(req.params.draftId); const value = validate(createSchema, req.body);
  const initial = await readBuilderContext(req.params.draftId, req.user);
  await Extra.init();
  const id = await withOfferingTermTransaction(initial.draft.academicTerm, async (session) => {
    const quote = await quoteExtraHours(req.params.draftId, req.user, value, session);
    const { draft, student } = quote.context;
    const request = new Extra({ draft: draft._id, student: draft.student, academicTerm: draft.academicTerm, requestedBy: req.user._id,
      semesterNumber: draft.semesterNumber, courses: quote.courses, totalHours: quote.totalHours, totalCost: quote.totalCost,
      graduatingWithinOneYear: student.graduatingWithinOneYear === true, note: value.note });
    await request.save({ session });
    return request._id;
  }, { lockCurriculum: true });
  const request = await readDetail(id, req.user);
  // #120 - after the request is saved, so a failed notification never undoes it.
  await notifyCoordinators('EXTRA_HOURS_REQUESTED', { requestId: id, studentId: initial.draft.student, advisor: req.user, hours: request.totalHours });
  res.status(201).json({ request });
});
export const listDraftExtraHoursRequests = endpoint(async (req, res) => {
  validId(req.params.draftId);
  const { draft } = await readBuilderContext(req.params.draftId, req.user);
  const rows = await Extra.find({ draft: draft._id, student: draft.student, academicTerm: draft.academicTerm }).sort({ createdAt: -1, _id: -1 }).populate(references).lean();
  const charges = await chargesFor(rows);
  res.json({ requests: rows.map((row) => serialize(row, charges.get(idOf(row)))) });
});
export const listExtraHoursRequests = endpoint(async (req, res) => {
  const { page, limit, ...filters } = validate(listSchema, req.query);
  const filter = await listFilter(filters);
  const cancellationPending = { $eq: ['$cancellation.status', 'PENDING'] };
  const [rows, total] = await Promise.all([
    Extra.aggregate([
      { $match: filter },
      { $set: {
        cancellationPriority: { $cond: [cancellationPending, 1, 0] },
        priorityDate: { $cond: [cancellationPending, '$cancellation.requestedAt', '$createdAt'] },
      } },
      { $sort: { cancellationPriority: -1, priorityDate: -1, createdAt: -1, _id: -1 } },
      { $skip: (page - 1) * limit },
      { $limit: limit },
    ]),
    Extra.countDocuments(filter),
  ]);
  await Extra.populate(rows, references);
  const charges = await chargesFor(rows);
  res.json({ requests: rows.map((row) => serialize(row, charges.get(idOf(row)))), total, page, limit });
});
export const getExtraHoursRequest = endpoint(async (req, res) => {
  validId(req.params.id); res.json({ request: await readDetail(req.params.id, req.user) });
});

const reverseAdvisorCharge = (reverse, notify) => endpoint(async (req, res) => {
  const { id } = req.params;
  validId(id);
  const { note } = validate(noteSchema, req.body);
  const charge = await reverse(id, req.user, note);
  await notify(charge.student, charge);
  res.json({ settlementStatus: charge.settlementStatus });
});

export const refundExtraHoursCharge = reverseAdvisorCharge(refundCharge, notifyExtraHoursRefunded);
export const cancelExtraHoursDeferredCharge = reverseAdvisorCharge(cancelDeferredCharge, notifyExtraHoursDeferredCancelled);
export const withdrawExtraHoursRequest = endpoint(async (req, res) => {
  const { id } = req.params;
  validId(id);
  const initial = await Extra.findById(id).lean();
  if (!initial) throw advisingError(404, 'EXTRA_HOURS_NOT_FOUND', 'Extra-hours request not found');

  await withOfferingTermTransaction(initial.academicTerm, async (session) => {
    await readBuilderContext(initial.draft, req.user, session);
    const withdrawn = await Extra.findOneAndUpdate(
      { _id: id, status: 'PENDING', isPaid: { $ne: true } },
      { $set: { status: 'WITHDRAWN', withdrawnBy: req.user._id, withdrawnAt: new Date() } },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (!withdrawn) throw advisingError(409, 'NOT_PENDING', 'Only a pending extra-hours request can be withdrawn.');
  }, { lockCurriculum: true });
  res.json({ request: await readDetail(id, req.user) });
});
export const decideExtraHoursRequest = (status) => endpoint(async (req, res) => {
  validId(req.params.id); const value = validate(noteSchema, req.body);
  const initial = await Extra.findById(req.params.id).lean();
  if (!initial) throw advisingError(404, 'EXTRA_HOURS_NOT_FOUND', 'Extra-hours request not found');
  await withOfferingTermTransaction(initial.academicTerm, async (session) => {
    const request = await Extra.findById(req.params.id).session(session).lean();
    if (request.status !== 'PENDING') throw advisingError(409, 'NOT_PENDING', 'This extra-hours request has already been decided.');
    if (status === 'APPROVED') {
      const quote = await quoteExtraHours(request.draft, req.user, { courses: request.courses.map((row) => ({ courseId: idOf(row.courseId), hours: row.hours })) }, session, { deciding: true });
      if (quoteKey(quote.courses) !== quoteKey(request.courses)) throw advisingError(409, 'QUOTE_CHANGED', 'The price or course hours changed. Reject and resubmit this request.');
    }
    const updated = await Extra.findOneAndUpdate({ _id: request._id, status: 'PENDING' }, { $set: {
      status, responseNote: value.note, decidedBy: req.user._id, decidedAt: new Date(),
    } }, { session, returnDocument: 'after', runValidators: true });
    if (!updated) throw advisingError(409, 'NOT_PENDING', 'This request has already been decided.');
  }, { lockCurriculum: true });
  // #117 - after the decision is committed, so a failed notification never undoes it.
  await notifyExtraHoursDecision({ studentId: initial.student, status, totalHours: initial.totalHours, note: value.note });
  res.json({ request: await readDetail(req.params.id, req.user) });
});

// #95: Advising student reads their own extra-hours requests, including decisions,
// settlement statuses and any cancellation requests/decisions.
export const listMyExtraHoursRequests = endpoint(async (req, res) => {
  if (req.user?.role !== 'advising_student') {
    throw advisingError(403, 'FORBIDDEN', 'Only an advising student can view their own extra-hours requests here.');
  }
  const rows = await Extra.find({ student: req.user._id }).sort({ createdAt: -1, _id: -1 }).populate(references).lean();
  const charges = await chargesFor(rows);
  res.json({ requests: rows.map((row) => serialize(row, charges.get(idOf(row)))) });
});

// Advising student initiates a cancel extra-hours request on one of their own
// Coordinator-approved extra-hours requests.
export const requestExtraHoursCancellation = endpoint(async (req, res) => {
  if (req.user?.role !== 'advising_student') {
    throw advisingError(403, 'FORBIDDEN', 'Only an advising student can submit a cancel extra-hours request.');
  }
  validId(req.params.id);
  const value = validate(cancellationRequestSchema, req.body);
  const initial = await Extra.findById(req.params.id).lean();
  if (!initial || idOf(initial.student) !== idOf(req.user)) {
    throw advisingError(404, 'EXTRA_HOURS_NOT_FOUND', 'Extra-hours request not found');
  }

  const now = new Date();
  await withOfferingTermTransaction(initial.academicTerm, async (session) => {
    const request = await Extra.findById(req.params.id).session(session).lean();
    if (!request || idOf(request.student) !== idOf(req.user)) {
      throw advisingError(404, 'EXTRA_HOURS_NOT_FOUND', 'Extra-hours request not found');
    }
    if (request.status !== 'APPROVED') {
      throw advisingError(409, 'REQUEST_NOT_APPROVED', 'Only a Coordinator-approved extra-hours request can be cancelled.');
    }
    if (request.cancellation?.status === 'PENDING') {
      throw advisingError(409, 'CANCELLATION_ALREADY_PENDING', 'A cancellation request is already pending for these extra hours.');
    }
    if (request.cancellation?.status === 'APPROVED') {
      throw advisingError(409, 'ALREADY_CANCELLED', 'This extra-hours request has already been cancelled.');
    }
    const term = await AcademicTerm.findById(request.academicTerm).session(session).lean();
    if (!term || term.isArchived) {
      throw advisingError(409, 'DRAFT_TERM_ARCHIVED', 'The academic term is archived.');
    }
    const draft = await DraftSchedule.findOne({
      _id: request.draft, student: request.student, academicTerm: request.academicTerm,
    }).session(session).lean();
    if (!draft) {
      throw advisingError(409, 'DRAFT_UNAVAILABLE', 'The matching schedule draft is unavailable.');
    }
    if (String(draft.status).toUpperCase() === 'PROCESSED') {
      throw advisingError(409, 'SCHEDULE_PROCESSED', 'This schedule has already been processed. Ask your Advisor or Coordinator to reopen it before cancelling extra hours.');
    }
    const charge = await ExtraHoursCharge.findOne({ request: request._id }).session(session).lean();
    if (charge?.settlementStatus === 'REFUNDED'
      || (charge?.settlementStatus === 'CANCELLED' && charge?.settlementOption === 'NEXT_INSTALLMENT')) {
      throw advisingError(409, 'ALREADY_CANCELLED', 'This extra-hours charge has already been reversed.');
    }
    if (openCheckout(charge, now)) {
      throw advisingError(409, 'PAYMENT_IN_PROGRESS', 'A gateway payment is currently in progress for this request.');
    }

    const cancellation = {
      status: 'PENDING',
      reason: value.reason,
      requestedBy: actorSnapshot(req.user),
      requestedAt: now,
      responseNote: null,
      decidedBy: null,
      decidedAt: null,
    };
    const updated = await Extra.findOneAndUpdate(
      {
        _id: request._id,
        status: 'APPROVED',
        $and: [
          { 'cancellation.status': { $ne: 'PENDING' } },
          { 'cancellation.status': { $ne: 'APPROVED' } },
        ],
      },
      { $set: { cancellation } },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (!updated) {
      throw advisingError(409, 'CANCELLATION_ALREADY_PENDING', 'A cancellation request is already pending or approved for these extra hours.');
    }
  }, { lockCurriculum: true });

  await notifyCoordinators('EXTRA_HOURS_CANCELLATION_REQUESTED', {
    requestId: initial._id, studentId: initial.student, hours: initial.totalHours,
  });
  res.status(201).json({ request: await readDetail(req.params.id, req.user) });
});

// Coordinator (and ONLY Coordinator) approves or rejects a pending student extra-hours
// cancellation request. Approval removes the allocated courses and their assigned slots
// from the schedule and deactivates the extra hours; Mariam (#102) handles any refund
// or deferred-charge reversal. Rejection leaves everything unchanged.
export const decideExtraHoursCancellation = (decisionStatus) => endpoint(async (req, res) => {
  if (req.user?.role !== 'coordinator') {
    throw advisingError(403, 'FORBIDDEN', 'Only a Coordinator can approve or reject an extra-hours cancellation request.');
  }
  validId(req.params.id);
  const value = validate(noteSchema, req.body);
  const initial = await Extra.findById(req.params.id).lean();
  if (!initial) throw advisingError(404, 'EXTRA_HOURS_NOT_FOUND', 'Extra-hours request not found');

  const now = new Date();
  await withOfferingTermTransaction(initial.academicTerm, async (session) => {
    const request = await Extra.findById(req.params.id).session(session).lean();
    if (!request) throw advisingError(404, 'EXTRA_HOURS_NOT_FOUND', 'Extra-hours request not found');
    if (request.status !== 'APPROVED' || request.cancellation?.status !== 'PENDING') {
      throw advisingError(409, 'NOT_PENDING', 'No pending extra-hours cancellation request to decide.');
    }

    let draft = null;
    let offeringIds = [];
    if (decisionStatus === 'APPROVED') {
      const term = await AcademicTerm.findById(request.academicTerm).session(session).lean();
      if (!term || term.isArchived) {
        throw advisingError(409, 'DRAFT_TERM_ARCHIVED', 'A non-archived academic term is required to approve cancellation.');
      }
      draft = await DraftSchedule.findOne({
        _id: request.draft, student: request.student, academicTerm: request.academicTerm,
      }).session(session).lean();
      if (!draft) {
        throw advisingError(409, 'DRAFT_UNAVAILABLE', 'The matching schedule draft is unavailable.');
      }
      if (String(draft.status).toUpperCase() === 'PROCESSED') {
        throw advisingError(409, 'SCHEDULE_PROCESSED', 'Reopen the processed schedule before approving extra-hours cancellation.');
      }
      const charge = await ExtraHoursCharge.findOne({ request: request._id }).session(session).lean();
      if (openCheckout(charge, now)) {
        throw advisingError(409, 'PAYMENT_IN_PROGRESS', 'A gateway payment is currently in progress for this request.');
      }
      const courseIds = request.courses.map((row) => row.courseId);
      const termOfferings = await CourseOffering.find({ course: { $in: courseIds }, term: request.academicTerm })
        .select('_id').session(session).lean();
      offeringIds = [...new Set([
        ...request.courses.map((row) => idOf(row.offeringId)),
        ...termOfferings.map((row) => idOf(row._id)),
      ])];
    }

    const decidedEntry = {
      status: decisionStatus,
      reason: request.cancellation.reason,
      requestedBy: request.cancellation.requestedBy,
      requestedAt: request.cancellation.requestedAt,
      responseNote: value.note,
      decidedBy: actorSnapshot(req.user),
      decidedAt: now,
    };
    const nextHistory = [...(request.cancellationHistory ?? []), decidedEntry];
    const updated = await Extra.findOneAndUpdate(
      { _id: request._id, status: 'APPROVED', 'cancellation.status': 'PENDING' },
      {
        $set: {
          cancellation: decidedEntry,
          cancellationHistory: nextHistory,
          ...(decisionStatus === 'APPROVED' ? { hoursActivated: false } : {}),
        },
      },
      { session, returnDocument: 'after', runValidators: true },
    ).lean();
    if (!updated) throw advisingError(409, 'NOT_PENDING', 'This extra-hours cancellation request has already been decided.');

    if (decisionStatus === 'APPROVED') {
      await releaseRemovedCourse(draft, offeringIds, session);
    }
  }, { lockCurriculum: true });

  await notifyExtraHoursCancellationDecision({
    studentId: initial.student, status: decisionStatus, totalHours: initial.totalHours, note: value.note,
  });
  res.json({ request: await readDetail(req.params.id, req.user) });
});

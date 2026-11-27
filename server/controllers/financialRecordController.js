import Joi from 'joi';
import mongoose from 'mongoose';
import ExtraHoursCharge, { SETTLEMENT_OPTIONS, SETTLEMENT_STATUSES } from '../models/extraHoursChargeModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import User from '../models/userModel.js';
import { cancelDeferredCharge, paymentError, refundCharge, toChargeView } from './extraHoursPaymentService.js';
import { notifyExtraHoursDeferredCancelled, notifyExtraHoursRefunded } from '../config/notifications.js';

// Extra-hours financial records for Coordinators and Administrators (Mariam, #98-#101,
// and the data behind #127's export). A record is the charge of one approved request on
// which the student made a choice: Paid, Deferred, Failed, Cancelled or Refunded.
// Its id is the extra-hours request id, as on the student side.

const RECORD_STATUSES = SETTLEMENT_STATUSES.filter((status) => status !== 'AWAITING_PAYMENT_CHOICE');
const dateOnly = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).custom((value, helpers) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : helpers.error('any.invalid');
});
const listSchema = Joi.object({
  search: Joi.string().trim().max(100).allow(''),
  settlementOption: Joi.string().trim().uppercase().valid(...SETTLEMENT_OPTIONS).allow(''),
  status: Joi.string().trim().uppercase().valid(...RECORD_STATUSES).allow(''),
  fromDate: dateOnly.allow(''),
  toDate: dateOnly.allow(''),
}).unknown(false);

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const idOf = (value) => String(value?._id ?? value);
const latest = (dates) => dates.filter(Boolean).map((date) => new Date(date)).sort((a, b) => b - a)[0] ?? null;

// #98 "relevant date": when the current status came about (Mariam, 13 Nov 2026).
// Refunded, or deferred and then cancelled by staff: the reversal. Paid or deferred:
// the settlement. A failed or cancelled gateway payment: its last attempt.
export function recordDate(charge) {
  const status = charge.settlementStatus;
  if (status === 'REFUNDED' || (status === 'CANCELLED' && charge.settlementOption === 'NEXT_INSTALLMENT')) {
    return latest((charge.reversals ?? []).map((row) => row.at)) ?? charge.updatedAt ?? null;
  }
  if (status === 'PAID' || status === 'DEFERRED_TO_NEXT_INSTALLMENT') return charge.settledAt ? new Date(charge.settledAt) : null;
  return latest((charge.attempts ?? []).map((row) => row.completedAt ?? row.startedAt)) ?? charge.updatedAt ?? null;
}

// Calendar day in the university's timezone, as the slot-change queue filters (#45).
export const cairoDay = (date) => new Date(date).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

// Search student IDs, request IDs, financial record IDs, and payment references.
// The text is literal and case-insensitive, including ID fragments.
export async function searchFilter(search) {
  const pattern = new RegExp(escapeRegex(search), 'i');
  const students = await User.distinct('_id', { studentId: pattern });
  const or = [
    { student: { $in: students } },
    { transactionReference: pattern },
    { deferredChargeReference: pattern },
    { 'attempts.reference': pattern },
  ];
  if (mongoose.isObjectIdOrHexString(search)) {
    const id = new mongoose.Types.ObjectId(search);
    or.push({ request: id }, { _id: id });
  } else if (/^[a-f0-9]{1,23}$/i.test(search)) {
    for (const field of ['$request', '$_id']) {
      or.push({
        $expr: { $regexMatch: { input: { $ifNull: [{ $toString: field }, ''] }, regex: search.toLowerCase() } },
      });
    }
  }
  return { $or: or };
}

const studentView = (student) => (student?._id
  ? { id: idOf(student._id), fullName: student.fullName ?? null, studentId: student.studentId ?? null, email: student.email ?? null }
  : null);

// What a list row shows (#98); the detail adds courses, attempts and reversals (#101).
export function toRecordSummary(request, charge) {
  const quote = toChargeView(request, charge);
  return {
    id: quote.id,
    requestId: quote.requestId,
    chargeId: quote.chargeId,
    student: studentView(charge.student),
    termName: quote.termName,
    totalHours: quote.totalHours,
    totalAmount: charge.totalAmount,
    settlementOption: quote.settlementOption,
    settlementStatus: quote.settlementStatus,
    paymentMethod: quote.paymentMethod,
    transactionReference: quote.transactionReference,
    deferredChargeReference: quote.deferredChargeReference,
    installment: quote.installment,
    receiptId: quote.receiptId,
    recordDate: recordDate(charge),
    settledAt: quote.settledAt,
    createdAt: charge.createdAt ?? null,
  };
}

export function toRecordDetail(request, charge) {
  const quote = toChargeView(request, charge);
  return {
    ...toRecordSummary(request, charge),
    courses: quote.courses,
    approval: quote.approval,
    // Mazen's cancellation of the request; refund/cancel (#102) needs status APPROVED.
    cancellation: request.cancellation ? {
      status: request.cancellation.status, reason: request.cancellation.reason ?? null,
      requestedAt: request.cancellation.requestedAt ?? null, responseNote: request.cancellation.responseNote ?? null,
      decidedAt: request.cancellation.decidedAt ?? null,
    } : null,
    receipt: charge.receipt ? { number: charge.receipt.number, kind: charge.receipt.kind, issuedAt: charge.receipt.issuedAt } : null,
    attempts: (charge.attempts ?? []).map((row) => ({
      method: row.method, status: row.status, reference: row.reference ?? null,
      gatewaySessionId: row.gatewaySessionId ?? null, gatewayOrderId: row.gatewayOrderId ?? null,
      gatewayTransactionId: row.gatewayTransactionId ?? null, walletTransactionId: row.walletTransactionId ? idOf(row.walletTransactionId) : null,
      failureReason: row.failureReason ?? null, startedAt: row.startedAt, completedAt: row.completedAt ?? null,
    })),
    reversals: (charge.reversals ?? []).map((row) => ({
      id: row._id ? idOf(row._id) : null, kind: row.kind, amount: row.amount, note: row.note ?? '',
      by: { fullName: row.by?.fullName ?? null, email: row.by?.email ?? null, role: row.by?.role ?? null },
      at: row.at, walletTransactionId: row.walletTransactionId ? idOf(row.walletTransactionId) : null,
    })),
    updatedAt: charge.updatedAt ?? null,
  };
}

const endpoint = (fn) => async (req, res, next) => {
  try { return await fn(req, res); }
  catch (error) {
    if (error.status) {
      const { status, code, message, stack, ...details } = error;
      return res.status(status).json({ error: message, code, ...details });
    }
    return next(error);
  }
};

async function requestsFor(charges) {
  if (!charges.length) return new Map();
  const requests = await ExtraHoursRequest.find({ _id: { $in: charges.map((row) => row.request) } }).populate('academicTerm', 'name').lean();
  return new Map(requests.map((row) => [idOf(row._id), row]));
}

// GET /api/financial-records?search=&settlementOption=&status=&fromDate=&toDate= - #98-#100
// Every matching record, newest relevant date first, as { records, total }. The whole
// filtered set is returned (no pages) so the exported CSV (#127) matches what is shown.
// fromDate/toDate are inclusive Cairo calendar days. 400 INVALID_QUERY.
export const listFinancialRecords = endpoint(async (req, res) => {
  const { error, value } = listSchema.validate(req.query ?? {});
  if (error) throw paymentError(400, 'INVALID_QUERY', error.details[0].message);
  if (value.fromDate && value.toDate && value.fromDate > value.toDate) {
    throw paymentError(400, 'INVALID_QUERY', 'fromDate must be on or before toDate');
  }
  const filter = { settlementStatus: value.status || { $ne: 'AWAITING_PAYMENT_CHOICE' } };
  if (value.settlementOption) filter.settlementOption = value.settlementOption;
  if (value.search) Object.assign(filter, await searchFilter(value.search));

  const charges = await ExtraHoursCharge.find(filter).populate('student', 'fullName studentId email').lean();
  const inRange = charges.filter((charge) => {
    if (!value.fromDate && !value.toDate) return true;
    const date = recordDate(charge);
    if (!date) return false;
    const day = cairoDay(date);
    return (!value.fromDate || day >= value.fromDate) && (!value.toDate || day <= value.toDate);
  });
  const requests = await requestsFor(inRange);
  const records = inRange
    .filter((charge) => requests.has(idOf(charge.request)))
    .map((charge) => toRecordSummary(requests.get(idOf(charge.request)), charge))
    .sort((a, b) => (new Date(b.recordDate ?? 0) - new Date(a.recordDate ?? 0)) || b.chargeId.localeCompare(a.chargeId));
  res.json({ records, total: records.length });
});

// GET /api/financial-records/:recordId - #101 (recordId is the extra-hours request id)
// { record } with the student, courses, approval, receipt, every attempt and every reversal.
// 400 INVALID_ID, 404 RECORD_NOT_FOUND.
function checkRecordId(recordId) {
  if (!mongoose.isObjectIdOrHexString(recordId)) throw paymentError(400, 'INVALID_ID', 'Invalid financial record ID');
}

async function readRecord(recordId) {
  const charge = await ExtraHoursCharge.findOne({ request: recordId, settlementStatus: { $ne: 'AWAITING_PAYMENT_CHOICE' } })
    .populate('student', 'fullName studentId email').lean();
  const request = charge && await ExtraHoursRequest.findOne({ _id: charge.request }).populate('academicTerm', 'name').lean();
  if (!request) throw paymentError(404, 'RECORD_NOT_FOUND', 'Financial record not found');
  return toRecordDetail(request, charge);
}

export const getFinancialRecord = endpoint(async (req, res) => {
  checkRecordId(req.params.recordId);
  res.json({ record: await readRecord(req.params.recordId) });
});

// #102: the staff note is required, as for every other Coordinator decision (Mariam, 26 Nov 2026).
const reversalBody = Joi.object({ note: Joi.string().trim().min(1).max(1000).required() }).unknown(false);

const reversal = (reverse, notify) => endpoint(async (req, res) => {
  checkRecordId(req.params.recordId);
  const { error, value } = reversalBody.validate(req.body ?? {});
  if (error) throw paymentError(400, 'INVALID_REQUEST', error.details[0].message);
  const reversed = await reverse(req.params.recordId, req.user, value.note);
  // #117 - after the reversal commits; a failed notification never undoes it.
  await notify(reversed.student, reversed);
  res.json({ record: await readRecord(req.params.recordId) });
});

// POST /api/financial-records/:recordId/refund { note } - #102
// Refunds a PAID charge of a request whose cancellation the Coordinator approved, to the
// student's wallet, once. 200 { record } with status REFUNDED and the REFUND reversal.
// 400 INVALID_ID / INVALID_REQUEST; 404 RECORD_NOT_FOUND;
// 409 CANCELLATION_NOT_APPROVED, ALREADY_REFUNDED, NOT_REFUNDABLE.
export const refundFinancialRecord = reversal(refundCharge, notifyExtraHoursRefunded);

// POST /api/financial-records/:recordId/cancel { note } - #102
// Cancels an unpaid deferred charge of a request whose cancellation the Coordinator
// approved; no money moves. 200 { record } with status CANCELLED and the CANCELLATION reversal.
// 400 INVALID_ID / INVALID_REQUEST; 404 RECORD_NOT_FOUND;
// 409 CANCELLATION_NOT_APPROVED, ALREADY_CANCELLED, NOT_CANCELLABLE.
export const cancelFinancialRecord = reversal(cancelDeferredCharge, notifyExtraHoursDeferredCancelled);

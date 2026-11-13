import { randomBytes } from 'node:crypto';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';

// Extra-hours settlement (Mariam, #88, #90-#94, #97-#102). The charge for an approved
// request is created the first time it is needed, so Mazen's approval code (#87)
// stays untouched.

export const paymentError = (status, code, message, details = {}) => Object.assign(new Error(message), { status, code, ...details });

export const REFERENCE_PREFIXES = Object.freeze({ TRANSACTION: 'TXN', DEFERRED_CHARGE: 'DEF', RECEIPT: 'RCPT' });

// e.g. TXN-2026-4F9A21C3. The unique indexes on the charge reject the (very unlikely) repeat.
export function newReference(prefix, now = new Date()) {
  if (!Object.values(REFERENCE_PREFIXES).includes(prefix)) throw new Error(`Unknown reference prefix ${prefix}`);
  return `${prefix}-${now.getUTCFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

const idOf = (value) => String(value?._id ?? value);

// Returns the charge of an APPROVED request, creating it (Awaiting Payment Choice) when
// missing. Safe to repeat and to race: the unique request index lets only one insert win,
// and the loser reads the winner's record.
export async function ensureChargeForRequest(request, session = null) {
  if (!request || request.status !== 'APPROVED') {
    throw paymentError(409, 'REQUEST_NOT_APPROVED', 'Only a Coordinator-approved extra-hours request can be settled.');
  }
  const existing = await ExtraHoursCharge.findOne({ request: request._id }).session(session);
  if (existing) return existing;
  try {
    const [created] = await ExtraHoursCharge.create([{
      request: request._id,
      student: idOf(request.student),
      academicTerm: idOf(request.academicTerm),
      totalHours: request.totalHours,
      totalAmount: request.totalCost,
    }], { session });
    return created;
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const winner = await ExtraHoursCharge.findOne({ request: request._id }).session(session);
    if (!winner) throw error;
    return winner;
  }
}

// #88: what the student sees for one approved request. The public id is the request's
// id; a request with no charge yet is shown as Awaiting Payment Choice.
export function toChargeView(request, charge = null) {
  return {
    id: idOf(request._id),
    requestId: idOf(request._id),
    chargeId: charge ? idOf(charge._id) : null,
    termName: request.academicTerm?.name ?? null,
    courses: (request.courses ?? []).map((row) => ({
      courseId: idOf(row.courseId), code: row.code, name: row.name, creditHours: row.creditHours,
      hours: row.hours, repeated: row.repeated, pricePerHour: row.pricePerHour, subtotal: row.subtotal,
    })),
    totalHours: request.totalHours,
    totalAmount: request.totalCost,
    approval: { note: request.responseNote ?? null, decidedAt: request.decidedAt ?? null },
    settlementOption: charge?.settlementOption ?? null,
    settlementStatus: charge?.settlementStatus ?? 'AWAITING_PAYMENT_CHOICE',
    paymentMethod: charge?.paymentMethod ?? null,
    transactionReference: charge?.transactionReference ?? null,
    deferredChargeReference: charge?.deferredChargeReference ?? null,
    installment: charge?.installment?.label ?? null,
    receiptId: charge?.receipt?.number ?? null,
    settledAt: charge?.settledAt ?? null,
    createdAt: request.decidedAt ?? request.createdAt ?? null,
  };
}

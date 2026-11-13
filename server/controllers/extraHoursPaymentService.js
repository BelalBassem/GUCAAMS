import { randomBytes } from 'node:crypto';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import AcademicTerm from '../models/termModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { deriveTermDetails } from '../config/termDetails.js';
import { createCheckout } from '../config/paymentGateway.js';
import { debitWallet } from './walletService.js';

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

// #90: the request stays Awaiting Payment Choice until an option is confirmed. A failed
// or cancelled gateway payment confirms nothing, so every option opens again (Mariam,
// 13 Nov 2026). Paid, deferred and refunded charges are final, and so is a deferred
// charge that staff cancelled (#102). While a gateway checkout is still open, the other
// options are refused so the student cannot pay twice, until that checkout reports
// failure or cancellation or is older than CHECKOUT_TIMEOUT_MINUTES.
export const CHECKOUT_TIMEOUT_MINUTES = 30;
const CHECKOUT_TIMEOUT_MS = CHECKOUT_TIMEOUT_MINUTES * 60 * 1000;
const REOPENED_BY_GATEWAY = ['FAILED', 'CANCELLED'];

export function openCheckout(charge, now = new Date()) {
  return (charge?.attempts ?? []).find((row) => row.status === 'OPEN' && now - new Date(row.startedAt) < CHECKOUT_TIMEOUT_MS) ?? null;
}

// Throws unless the student may confirm an option now. No charge yet means nothing was chosen.
export function assertChoosable(charge, now = new Date()) {
  if (!charge) return;
  const status = charge.settlementStatus;
  if (status === 'CANCELLED' && charge.settlementOption === 'NEXT_INSTALLMENT') {
    throw paymentError(409, 'CHARGE_CANCELLED', 'This deferred charge was cancelled by the university and can no longer be settled.');
  }
  if (status !== 'AWAITING_PAYMENT_CHOICE' && !REOPENED_BY_GATEWAY.includes(status)) {
    throw paymentError(409, 'CHOICE_ALREADY_MADE', 'A payment choice was already confirmed for this request.', { settlementStatus: status });
  }
  const open = openCheckout(charge, now);
  if (open) {
    throw paymentError(409, 'PAYMENT_IN_PROGRESS', 'A gateway payment for this request is still in progress.',
      { expiresAt: new Date(new Date(open.startedAt).getTime() + CHECKOUT_TIMEOUT_MS) });
  }
}

// The same rule as a database filter, for the compare-and-set update that confirms an
// option, so two requests racing to settle one charge cannot both succeed.
export function choosableFilter(chargeId, now = new Date()) {
  return {
    _id: chargeId,
    $or: [
      { settlementStatus: 'AWAITING_PAYMENT_CHOICE' },
      { settlementStatus: 'FAILED' },
      { settlementStatus: 'CANCELLED', settlementOption: { $ne: 'NEXT_INSTALLMENT' } },
    ],
    attempts: { $not: { $elemMatch: { status: 'OPEN', startedAt: { $gt: new Date(now.getTime() - CHECKOUT_TIMEOUT_MS) } } } },
  };
}

const APPROVED_OWN = (requestId, student) => ({ _id: requestId, student: student._id, status: 'APPROVED' });
const notFound = () => paymentError(404, 'EXTRA_HOURS_NOT_FOUND', 'Approved extra-hours request not found');
const alreadyChosen = () => paymentError(409, 'CHOICE_ALREADY_MADE', 'A payment choice was already confirmed for this request.');

// Runs a settlement under the same curriculum/term transaction as Mazen's approval
// (#87) and the builder, re-reading the student's own approved request inside it.
async function settleUnderTermLock(requestId, student, work) {
  const initial = await ExtraHoursRequest.findOne(APPROVED_OWN(requestId, student)).select('academicTerm').lean();
  if (!initial) throw notFound();
  return withOfferingTermTransaction(idOf(initial.academicTerm), async (session) => {
    const request = await ExtraHoursRequest.findOne(APPROVED_OWN(requestId, student)).populate('academicTerm', 'name').session(session).lean();
    if (!request) throw notFound();
    const charge = await ensureChargeForRequest(request, session);
    return work({ request, charge, session });
  }, { lockCurriculum: true });
}

// #91: pay the whole approved amount from the wallet. The wallet debit, the charge, the
// receipt and Mazen's isPaid/paidAt/paymentReference commit together or not at all.
// A short balance refuses the payment (no split payments) and changes nothing.
export async function payWithWallet(requestId, student, now = new Date()) {
  return settleUnderTermLock(requestId, student, async ({ request, charge, session }) => {
    assertChoosable(charge, now);
    const transactionReference = newReference(REFERENCE_PREFIXES.TRANSACTION, now);
    const { wallet, transaction } = await debitWallet({
      userId: student._id, amount: charge.totalAmount,
      description: `Extra-hours payment for ${request.academicTerm?.name ?? 'the term'} (${transactionReference})`,
      referenceId: transactionReference, relatedType: 'EXTRA_HOURS_CHARGE', relatedId: charge._id,
    }, session);
    const settled = await ExtraHoursCharge.findOneAndUpdate(choosableFilter(charge._id, now), {
      $set: {
        settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'WALLET', transactionReference,
        receipt: { number: newReference(REFERENCE_PREFIXES.RECEIPT, now), kind: 'PAYMENT', issuedAt: now }, settledAt: now,
      },
      $push: { attempts: { method: 'WALLET', status: 'SUCCEEDED', walletTransactionId: transaction._id, startedAt: now, completedAt: now } },
    }, { session, returnDocument: 'after', runValidators: true });
    if (!settled) throw alreadyChosen();
    const paid = await ExtraHoursRequest.updateOne(
      { _id: request._id, status: 'APPROVED', isPaid: { $ne: true } },
      { $set: { isPaid: true, paidAt: now, paymentReference: transactionReference, hoursActivated: true, hoursActivatedAt: now } },
      { session, runValidators: true },
    );
    if (paid.modifiedCount !== 1) throw alreadyChosen();
    return { charge: toChargeView(request, settled), receiptId: settled.receipt.number, walletBalance: wallet.balance };
  });
}

// #91: Paymob sends the student back to returnUrl, which must be a page of our own
// frontend (CLIENT_URL in .env), so the pay route cannot be used to redirect students
// to other sites (Mariam, 13 Nov 2026).
export function checkReturnUrl(returnUrl) {
  const client = process.env.CLIENT_URL?.trim();
  if (!client) throw paymentError(503, 'GATEWAY_NOT_CONFIGURED', 'Gateway payments are not configured on this server.');
  let url;
  let origin;
  try {
    url = new URL(returnUrl);
    origin = new URL(client).origin;
  } catch {
    throw paymentError(400, 'INVALID_RETURN_URL', 'returnUrl must be a page of this website.');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== origin) {
    throw paymentError(400, 'INVALID_RETURN_URL', 'returnUrl must be a page of this website.');
  }
  return url.href;
}

const openAttempt = (chargeId, reference) => ({ _id: chargeId, attempts: { $elemMatch: { reference, status: 'OPEN' } } });

// #91: pay the whole amount through the Paymob test gateway. An OPEN attempt is
// reserved first, under the term lock and with the same compare-and-set as the other
// options, so a second checkout, a wallet payment or a deferral cannot start while it
// is open (#90). Paymob is called after that transaction commits so the lock is never
// held while waiting on the gateway. Nothing is paid or activated here: that happens
// only once the payment is verified with Paymob on return.
export async function startGatewayCheckout(requestId, student, returnUrl, now = new Date()) {
  const safeReturnUrl = checkReturnUrl(returnUrl);
  const reference = newReference(REFERENCE_PREFIXES.TRANSACTION, now);
  const { request, charge } = await settleUnderTermLock(requestId, student, async ({ request, charge, session }) => {
    assertChoosable(charge, now);
    const reserved = await ExtraHoursCharge.findOneAndUpdate(choosableFilter(charge._id, now), {
      $push: { attempts: { method: 'GATEWAY', status: 'OPEN', reference, startedAt: now } },
    }, { session, returnDocument: 'after', runValidators: true });
    if (!reserved) throw alreadyChosen();
    return { request, charge: reserved };
  });

  let checkout;
  try {
    checkout = await createCheckout({
      amount: charge.totalAmount, reference, customer: student, returnUrl: safeReturnUrl,
      description: `Extra hours ${request.academicTerm?.name ?? ''}`.trim(),
      expiresInSeconds: CHECKOUT_TIMEOUT_MINUTES * 60,
    });
  } catch (error) {
    // The gateway never started this attempt: release it so the student can choose again.
    await ExtraHoursCharge.updateOne(openAttempt(charge._id, reference), {
      $set: { 'attempts.$.status': 'CANCELLED', 'attempts.$.failureReason': `Gateway could not start the payment (${error.code ?? 'ERROR'})`, 'attempts.$.completedAt': new Date() },
    });
    throw error;
  }
  await ExtraHoursCharge.updateOne(openAttempt(charge._id, reference), {
    $set: { 'attempts.$.gatewaySessionId': checkout.intentionId, 'attempts.$.gatewayOrderId': checkout.orderId },
  });
  return {
    redirectUrl: checkout.checkoutUrl, reference,
    expiresAt: new Date(now.getTime() + CHECKOUT_TIMEOUT_MS),
    charge: toChargeView(request, charge),
  };
}

// #92: installments belong to the main semesters only (Winter and Spring; Mariam,
// 13 Nov 2026). Winter Y is followed by Spring Y+1. Every other term named Y (Spring,
// the summer rounds and the makeups, all in academic year Y-1/Y) is followed by Winter Y.
export function nextInstallmentName(termName) {
  const details = deriveTermDetails(termName);
  if (!details) return null;
  const year = Number(termName.slice(-4));
  return details.season === 'Winter' ? `Spring ${year + 1}` : `Winter ${year}`;
}

// #92: add the approved amount to the next university installment. No money moves: the
// wallet and the gateway are never touched and isPaid stays false, but the hours are
// activated at once. The charge, the DEF reference, the deferral confirmation and the
// activation commit together or not at all.
export async function deferToNextInstallment(requestId, student, now = new Date()) {
  return settleUnderTermLock(requestId, student, async ({ request, charge, session }) => {
    assertChoosable(charge, now);
    const label = nextInstallmentName(request.academicTerm?.name);
    if (!label) throw paymentError(409, 'NEXT_INSTALLMENT_UNAVAILABLE', 'The next installment term could not be determined for this request.');
    const term = await AcademicTerm.findOne({ name: label }).select('_id').session(session).lean();
    const settled = await ExtraHoursCharge.findOneAndUpdate(choosableFilter(charge._id, now), {
      $set: {
        settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', paymentMethod: null,
        deferredChargeReference: newReference(REFERENCE_PREFIXES.DEFERRED_CHARGE, now),
        installment: { academicTerm: term?._id ?? null, label },
        receipt: { number: newReference(REFERENCE_PREFIXES.RECEIPT, now), kind: 'DEFERRAL', issuedAt: now }, settledAt: now,
      },
    }, { session, returnDocument: 'after', runValidators: true });
    if (!settled) throw alreadyChosen();
    const activated = await ExtraHoursRequest.updateOne(
      { _id: request._id, status: 'APPROVED', isPaid: { $ne: true }, hoursActivated: { $ne: true } },
      { $set: { hoursActivated: true, hoursActivatedAt: now } },
      { session, runValidators: true },
    );
    if (activated.modifiedCount !== 1) throw alreadyChosen();
    return { charge: toChargeView(request, settled), receiptId: settled.receipt.number };
  });
}

import { randomBytes } from 'node:crypto';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import AcademicTerm from '../models/termModel.js';
import User from '../models/userModel.js';
import { withOfferingTermTransaction } from '../config/offeringTransactions.js';
import { deriveTermDetails } from '../config/termDetails.js';
import { createCheckout, findTransactionByReference, getTransaction } from '../config/paymentGateway.js';
import { creditWallet, debitWallet } from './walletService.js';
import { settlementBlockOf, settlementOf } from '../config/extraHoursSettlement.js';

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
  const settlementBlock = settlementBlockOf(request, charge);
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
    ...settlementOf(request, charge),
    ...(settlementBlock ? { settlementBlock } : {}),
    paymentMethod: charge?.paymentMethod ?? null,
    transactionReference: charge?.transactionReference ?? null,
    deferredChargeReference: charge?.deferredChargeReference ?? null,
    installment: charge?.installment?.label ?? null,
    receiptId: charge?.receipt?.number ?? null,
    settledAt: charge?.settledAt ?? null,
    createdAt: request.decidedAt ?? request.createdAt ?? null,
  };
}

// #94: the payment receipt or deferred-payment confirmation of one settled charge, in
// the shape the frontend's getReceipt expects. A deferral confirmation never says
// "paid": it carries the DEF reference, the installment and the amount still due.
// `status` is the charge's status now, so a later refund or cancellation shows.
export const RECEIPT_TITLES = Object.freeze({ PAYMENT: 'Payment receipt', DEFERRAL: 'Deferred-payment confirmation' });

export function toReceiptView(request, charge, student) {
  const deferral = charge.receipt.kind === 'DEFERRAL';
  const paidAttempt = deferral ? null : (charge.attempts ?? []).find((row) => row.status === 'SUCCEEDED' && row.reference === charge.transactionReference)
    ?? (charge.attempts ?? []).find((row) => row.status === 'SUCCEEDED' && row.method === charge.paymentMethod);
  const quote = toChargeView(request, charge);
  return {
    id: charge.receipt.number,
    receiptNumber: charge.receipt.number,
    kind: charge.receipt.kind,
    title: RECEIPT_TITLES[charge.receipt.kind],
    issuedAt: charge.receipt.issuedAt,
    confirmedAt: charge.settledAt ?? charge.receipt.issuedAt,
    chargeId: idOf(charge._id),
    requestId: idOf(request._id),
    student: { fullName: student.fullName ?? null, studentId: student.studentId ?? null, email: student.email ?? null },
    termName: quote.termName,
    courses: quote.courses,
    totalHours: quote.totalHours,
    totalAmount: charge.totalAmount,
    currency: 'EGP',
    status: charge.settlementStatus,
    settlementOption: charge.settlementOption,
    paymentMethod: deferral ? null : charge.paymentMethod,
    transactionReference: deferral ? null : charge.transactionReference,
    gatewayTransactionId: paidAttempt?.gatewayTransactionId ?? null,
    deferredChargeReference: deferral ? charge.deferredChargeReference : null,
    installment: deferral ? charge.installment?.label ?? null : null,
    amountDue: deferral ? charge.totalAmount : 0,
    statement: deferral
      ? `Not paid yet: EGP ${charge.totalAmount} will be added to your ${charge.installment?.label ?? 'next'} installment.`
      : `Paid in full: EGP ${charge.totalAmount} by ${charge.paymentMethod === 'GATEWAY' ? 'online payment' : 'wallet'}.`,
  };
}

// #97: one record of the student's payment and deferred-charge history: the charge's
// settlement option and status, every payment attempt (failed and cancelled ones
// included) and every refund or cancellation. Paymob session ids and staff contact
// details stay out of the student's view.
export function toHistoryView(request, charge) {
  const quote = toChargeView(request, charge);
  return {
    id: quote.id,
    requestId: quote.requestId,
    chargeId: quote.chargeId,
    termName: quote.termName,
    totalHours: quote.totalHours,
    totalAmount: charge.totalAmount,
    settlementOption: quote.settlementOption,
    settlementStatus: quote.settlementStatus,
    ...(quote.settlementBlock ? { settlementBlock: quote.settlementBlock } : {}),
    paymentMethod: quote.paymentMethod,
    transactionReference: quote.transactionReference,
    deferredChargeReference: quote.deferredChargeReference,
    installment: quote.installment,
    receiptId: quote.receiptId,
    receiptKind: charge.receipt?.kind ?? null,
    settledAt: quote.settledAt,
    createdAt: charge.createdAt ?? null,
    updatedAt: charge.updatedAt ?? null,
    attempts: (charge.attempts ?? []).map((row) => ({
      method: row.method, status: row.status, reference: row.reference ?? null,
      gatewayTransactionId: row.gatewayTransactionId ?? null, failureReason: row.failureReason ?? null,
      startedAt: row.startedAt, completedAt: row.completedAt ?? null,
    })),
    reversals: (charge.reversals ?? []).map((row) => ({
      kind: row.kind, amount: row.amount, note: row.note ?? '', byRole: row.by?.role ?? null, at: row.at,
    })),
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
async function settleUnderTermLock(requestId, student, work, { verifyingGatewayReturn = false } = {}) {
  const initial = await ExtraHoursRequest.findOne(APPROVED_OWN(requestId, student)).select('academicTerm').lean();
  if (!initial) throw notFound();
  return withOfferingTermTransaction(idOf(initial.academicTerm), async (session) => {
    const request = await ExtraHoursRequest.findOne(APPROVED_OWN(requestId, student)).populate('academicTerm', 'name').session(session).lean();
    if (!request) throw notFound();
    if (!verifyingGatewayReturn) {
      const block = settlementBlockOf(request);
      if (block) throw paymentError(409, block.code, block.message);
    }
    const charge = verifyingGatewayReturn
      ? await ExtraHoursCharge.findOne({ request: request._id }).session(session).lean()
      : await ensureChargeForRequest(request, session);
    if (verifyingGatewayReturn && !charge) throw paymentError(409, 'NO_GATEWAY_PAYMENT', 'No gateway payment was started for this request.');
    if (!verifyingGatewayReturn) {
      const block = settlementBlockOf(request, charge);
      if (block) throw paymentError(409, block.code, block.message);
    }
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
    await markRequestPaid(request, transactionReference, now, session);
    return { charge: toChargeView(request, settled), receiptId: settled.receipt.number, walletBalance: wallet.balance };
  });
}

// Mazen's isPaid/paidAt/paymentReference plus the activation flag, written in the
// same transaction as the charge; a second write for the same request fails.
async function markRequestPaid(request, transactionReference, now, session) {
  const paid = await ExtraHoursRequest.updateOne(
    { _id: request._id, status: 'APPROVED', isPaid: { $ne: true } },
    { $set: { isPaid: true, paidAt: now, paymentReference: transactionReference, hoursActivated: true, hoursActivatedAt: now } },
    { session, runValidators: true },
  );
  if (paid.modifiedCount !== 1) throw alreadyChosen();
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

// #91: what a Paymob transaction means for our charge. Only a completed, successful,
// not voided or refunded payment of the exact amount in EGP counts as paid.
export function gatewayOutcome(transaction, amount) {
  if (!transaction) return 'NONE';
  if (transaction.pending) return 'PENDING';
  const exact = transaction.currency === 'EGP' && transaction.amountCents === Math.round(amount * 100);
  if (transaction.success && !transaction.voided && !transaction.refunded && exact) return 'PAID';
  return 'FAILED';
}

const failureReasonOf = (transaction) => {
  if (transaction.success && !transaction.voided && !transaction.refunded) return 'The paid amount or currency did not match the charge.';
  return transaction.message ? `Declined by the gateway: ${transaction.message}` : 'Declined by the gateway.';
};

// Statuses from which a gateway payment may still settle the charge: no option is final yet.
const OPEN_TO_PAYMENT = [
  { settlementStatus: 'AWAITING_PAYMENT_CHOICE' },
  { settlementStatus: 'FAILED' },
  { settlementStatus: 'CANCELLED', settlementOption: { $ne: 'NEXT_INSTALLMENT' } },
];
const openToPayment = (charge) => OPEN_TO_PAYMENT.some((rule) => rule.settlementStatus === charge.settlementStatus
  && (!rule.settlementOption || charge.settlementOption !== 'NEXT_INSTALLMENT'));

// #91: the student is back from Paymob. The result is read from Paymob on the server,
// never taken from the browser: by `transactionId` (the `id` on the return address)
// when given, otherwise by the reference of the open attempt. Paymob is called before
// the term lock is taken; the writes then happen in one transaction.
//   PAID      the charge is paid, the request isPaid and activated, a receipt exists
//   FAILED    declined (or wrong amount): the charge is Failed and can be retried (#93)
//   CANCELLED the checkout expired unpaid: the charge is Cancelled and can be retried (#93)
//   PENDING   Paymob has not finished, or the student has not paid yet: nothing changes
//   DUPLICATE paid on Paymob after the charge was already settled another way: recorded
//             on the attempt for a refund, the charge is not changed
// Repeating a check after any of these changes nothing.
export async function verifyGatewayReturn(requestId, student, transactionId = null, now = new Date()) {
  const own = await ExtraHoursRequest.findOne(APPROVED_OWN(requestId, student)).select('_id').lean();
  if (!own) throw notFound();
  const before = await ExtraHoursCharge.findOne({ request: own._id }).lean();
  const gatewayAttempts = (before?.attempts ?? []).filter((row) => row.method === 'GATEWAY' && row.reference);

  let transaction;
  let reference;
  if (transactionId) {
    transaction = await getTransaction(transactionId);
    reference = transaction?.reference;
    if (!reference || !gatewayAttempts.some((row) => row.reference === reference)) {
      throw paymentError(400, 'TRANSACTION_MISMATCH', 'This gateway transaction does not belong to this extra-hours request.');
    }
  } else {
    const open = gatewayAttempts.filter((row) => row.status === 'OPEN').at(-1);
    const last = open ?? gatewayAttempts.at(-1);
    if (!last) throw paymentError(409, 'NO_GATEWAY_PAYMENT', 'No gateway payment was started for this request.');
    reference = last.reference;
    transaction = last.status === 'SUCCEEDED' ? null : await findTransactionByReference(reference);
  }
  const outcome = gatewayOutcome(transaction, before.totalAmount);

  return settleUnderTermLock(requestId, student, async ({ request, charge, session }) => {
    const view = (row) => toChargeView(request, row);
    const attempt = charge.attempts.find((row) => row.reference === reference);
    if (!attempt) throw paymentError(409, 'NO_GATEWAY_PAYMENT', 'This gateway attempt is no longer available.');
    const expiresAt = new Date(new Date(attempt.startedAt).getTime() + CHECKOUT_TIMEOUT_MS);

    const block = settlementBlockOf(request, charge);
    if (block) {
      // The provider may capture an expired checkout after a cancellation starts.
      // Preserve evidence of money received without settling or activating the request.
      if (outcome === 'PAID' && attempt.status !== 'SUCCEEDED') {
        const updated = await ExtraHoursCharge.findOneAndUpdate({
          _id: charge._id, attempts: { $elemMatch: { reference, status: { $ne: 'SUCCEEDED' } } },
        }, {
          $set: {
            'attempts.$.status': 'SUCCEEDED',
            'attempts.$.gatewayTransactionId': transaction.id,
            'attempts.$.completedAt': now,
            'attempts.$.requiresFinancialReview': true,
            'attempts.$.failureReason': 'Card payment received while settlement was blocked.',
          },
        }, { session, returnDocument: 'after', runValidators: true });
        if (updated) return { result: 'BLOCKED', block: settlementBlockOf(request, updated), charge: view(updated) };
      }
      return { result: 'BLOCKED', block, charge: view(charge) };
    }

    if (outcome === 'PAID') {
      if (charge.settlementStatus === 'PAID' && charge.transactionReference === reference) {
        return { result: 'PAID', charge: view(charge), receiptId: charge.receipt?.number ?? null };
      }
      if (!openToPayment(charge)) {
        if (attempt.status !== 'SUCCEEDED') {
          await ExtraHoursCharge.updateOne({ _id: charge._id }, {
            $set: {
              'attempts.$[paid].status': 'SUCCEEDED', 'attempts.$[paid].gatewayTransactionId': transaction.id, 'attempts.$[paid].completedAt': now,
              'attempts.$[paid].failureReason': 'Paid after the charge was already settled; this gateway payment must be refunded.',
            },
          }, { session, arrayFilters: [{ 'paid.reference': reference }] });
        }
        return { result: 'DUPLICATE', charge: view(charge) };
      }
      const settled = await ExtraHoursCharge.findOneAndUpdate({ _id: charge._id, $or: OPEN_TO_PAYMENT, 'attempts.reference': reference }, {
        $set: {
          settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'GATEWAY', transactionReference: reference,
          receipt: { number: newReference(REFERENCE_PREFIXES.RECEIPT, now), kind: 'PAYMENT', issuedAt: now }, settledAt: now,
          'attempts.$[paid].status': 'SUCCEEDED', 'attempts.$[paid].gatewayTransactionId': transaction.id,
          'attempts.$[paid].completedAt': now, 'attempts.$[paid].failureReason': null,
          // Any other checkout still open can no longer be used.
          'attempts.$[other].status': 'CANCELLED', 'attempts.$[other].completedAt': now,
          'attempts.$[other].failureReason': 'Superseded by a successful gateway payment.',
        },
      }, {
        session, returnDocument: 'after', runValidators: true,
        arrayFilters: [{ 'paid.reference': reference }, { 'other.status': 'OPEN', 'other.reference': { $ne: reference } }],
      });
      if (!settled) throw alreadyChosen();
      await markRequestPaid(request, reference, now, session);
      // newlyPaid: only this check settled the charge; repeated checks return PAID without it (#117).
      return { result: 'PAID', charge: view(settled), receiptId: settled.receipt.number, newlyPaid: true };
    }

    const expired = outcome === 'NONE' && now >= expiresAt;
    if (outcome === 'FAILED' || expired) {
      const status = outcome === 'FAILED' ? 'FAILED' : 'CANCELLED';
      if (attempt.status !== 'OPEN') return { result: attempt.status === 'FAILED' ? 'FAILED' : 'CANCELLED', charge: view(charge) };
      const updated = await ExtraHoursCharge.findOneAndUpdate({
        _id: charge._id, $or: OPEN_TO_PAYMENT, attempts: { $elemMatch: { reference, status: 'OPEN' } },
      }, {
        $set: {
          settlementOption: 'PAY_NOW', settlementStatus: status, paymentMethod: 'GATEWAY',
          'attempts.$.status': status, 'attempts.$.completedAt': now,
          'attempts.$.gatewayTransactionId': transaction?.id ?? null,
          'attempts.$.failureReason': outcome === 'FAILED' ? failureReasonOf(transaction) : 'The checkout expired without a payment.',
        },
      }, { session, returnDocument: 'after', runValidators: true });
      // newlyDeclined: only this check recorded the decline; repeated checks return FAILED without it (#117).
      return { result: status, charge: view(updated ?? charge), ...(status === 'FAILED' && updated ? { newlyDeclined: true } : {}) };
    }

    if (attempt.status !== 'OPEN') {
      // Nothing new from Paymob about an attempt that was already closed.
      const result = charge.settlementStatus === 'PAID' && charge.transactionReference === reference ? 'PAID' : attempt.status === 'FAILED' ? 'FAILED' : 'CANCELLED';
      return { result, charge: view(charge), receiptId: result === 'PAID' ? charge.receipt?.number ?? null : undefined };
    }
    return { result: 'PENDING', charge: view(charge), expiresAt };
  }, { verifyingGatewayReturn: true });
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

// #102: staff reverse the charge of a request whose cancellation the Coordinator
// approved. Mazen's approval (POST /api/extra-hours-requests/:id/cancel-request/approve)
// already removed the courses and slots and deactivated the hours; this settles the money.
// A PAID charge is refunded to the student's wallet whatever the payment method; a
// deferred charge is cancelled and no money moves (Mariam, 26 Nov 2026). Each reversal
// is recorded once on the charge and nothing is deleted. isPaid/paidAt/paymentReference
// stay set as the record that the money was received.
const staffSnapshot = (user) => ({ user: user._id, fullName: user.fullName, email: user.email, role: user.role });
const recordNotFound = () => paymentError(404, 'RECORD_NOT_FOUND', 'Financial record not found');

async function reverseUnderTermLock(recordId, staff, work) {
  const initial = await ExtraHoursRequest.findOne({ _id: recordId }).select('academicTerm').lean();
  if (!initial) throw recordNotFound();
  return withOfferingTermTransaction(idOf(initial.academicTerm), async (session) => {
    const request = await ExtraHoursRequest.findOne({ _id: recordId }).session(session).lean();
    if (!request) throw recordNotFound();
    if (staff.role === 'advisor') {
      // Lock the student's document so a concurrent Advisor reassignment is serialized with the reversal.
      const student = await User.findOneAndUpdate(
        { _id: request.student, role: 'advising_student', isActive: true, assignedAdvisor: staff._id },
        { $inc: { __v: 1 } },
        { session, timestamps: false },
      ).select('_id');
      if (!student) throw recordNotFound();
    }
    const charge = await ExtraHoursCharge.findOne({ request: request._id }).session(session).lean();
    // As in #101, a request with no payment choice has no financial record.
    if (!charge || charge.settlementStatus === 'AWAITING_PAYMENT_CHOICE') throw recordNotFound();
    if (request.status !== 'APPROVED' || request.cancellation?.status !== 'APPROVED') {
      throw paymentError(409, 'CANCELLATION_NOT_APPROVED',
        'An extra-hours cancellation request must be approved by the Coordinator before refunding or cancelling this charge.');
    }
    const result = await work({ charge, session });
    // Already false after the cancellation approval; repeated so a reversal never leaves the hours active.
    await ExtraHoursRequest.updateOne({ _id: request._id }, { $set: { hoursActivated: false } }, { session });
    return result;
  }, { lockCurriculum: true });
}

// POST /api/financial-records/:recordId/refund. The wallet credit, the REFUNDED status
// and the reversal commit together; the compare-and-set on PAID lets only one refund win.
export async function refundCharge(recordId, staff, note, now = new Date()) {
  return reverseUnderTermLock(recordId, staff, async ({ charge, session }) => {
    if (charge.settlementStatus === 'REFUNDED') throw paymentError(409, 'ALREADY_REFUNDED', 'This charge was already refunded.');
    if (charge.settlementStatus !== 'PAID') {
      throw paymentError(409, 'NOT_REFUNDABLE', 'Only a paid charge can be refunded.', { settlementStatus: charge.settlementStatus });
    }
    const { transaction } = await creditWallet({
      userId: charge.student, amount: charge.totalAmount,
      description: `Refund of extra-hours payment (${charge.transactionReference})`,
      referenceId: charge.transactionReference, relatedType: 'EXTRA_HOURS_CHARGE', relatedId: charge._id,
    }, session);
    const refunded = await ExtraHoursCharge.findOneAndUpdate({ _id: charge._id, settlementStatus: 'PAID' }, {
      $set: { settlementStatus: 'REFUNDED' },
      $push: { reversals: { kind: 'REFUND', amount: charge.totalAmount, note, by: staffSnapshot(staff), at: now, walletTransactionId: transaction._id } },
    }, { session, returnDocument: 'after', runValidators: true });
    if (!refunded) throw paymentError(409, 'ALREADY_REFUNDED', 'This charge was already refunded.');
    return refunded;
  });
}

// POST /api/financial-records/:recordId/cancel. The deferred amount is no longer owed:
// the charge becomes CANCELLED (option stays NEXT_INSTALLMENT) and the wallet is not touched.
export async function cancelDeferredCharge(recordId, staff, note, now = new Date()) {
  return reverseUnderTermLock(recordId, staff, async ({ charge, session }) => {
    if (charge.settlementStatus === 'CANCELLED' && charge.settlementOption === 'NEXT_INSTALLMENT') {
      throw paymentError(409, 'ALREADY_CANCELLED', 'This deferred charge was already cancelled.');
    }
    if (charge.settlementStatus !== 'DEFERRED_TO_NEXT_INSTALLMENT') {
      throw paymentError(409, 'NOT_CANCELLABLE', 'Only an unpaid deferred charge can be cancelled.', { settlementStatus: charge.settlementStatus });
    }
    const cancelled = await ExtraHoursCharge.findOneAndUpdate({ _id: charge._id, settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT' }, {
      $set: { settlementStatus: 'CANCELLED' },
      $push: { reversals: { kind: 'CANCELLATION', amount: charge.totalAmount, note, by: staffSnapshot(staff), at: now, walletTransactionId: null } },
    }, { session, returnDocument: 'after', runValidators: true });
    if (!cancelled) throw paymentError(409, 'ALREADY_CANCELLED', 'This deferred charge was already cancelled.');
    return cancelled;
  });
}

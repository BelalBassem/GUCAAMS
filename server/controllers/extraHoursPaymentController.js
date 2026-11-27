import Joi from 'joi';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import { createReceiptPdf, receiptFileName } from '../config/receiptPdf.js';
import {
  deferToNextInstallment, payWithWallet, paymentError, startGatewayCheckout, toChargeView, toHistoryView, toReceiptView, verifyGatewayReturn,
} from './extraHoursPaymentService.js';
import { notifyExtraHoursDeferred, notifyExtraHoursPaid, notifyExtraHoursPaymentDeclined } from '../config/notifications.js';

// Student-facing extra-hours settlement (Mariam). Every route is for the signed-in
// advising student and only ever reads that student's own approved requests.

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

function checkId(id) {
  if (!mongoose.isObjectIdOrHexString(id)) throw paymentError(400, 'INVALID_ID', 'Invalid extra-hours request ID');
}

const APPROVED_FOR = (student) => ({ student, status: 'APPROVED' });

async function chargesByRequest(requestIds) {
  const charges = await ExtraHoursCharge.find({ request: { $in: requestIds } }).lean();
  return new Map(charges.map((charge) => [String(charge.request), charge]));
}

// GET /api/extra-hours/me - #88
// Every Coordinator-approved extra-hours request of the signed-in student, newest
// first, with courses, credit hours, price per hour, subtotals, total and settlement.
export const getMyCharges = endpoint(async (req, res) => {
  const [requests, wallet] = await Promise.all([
    ExtraHoursRequest.find(APPROVED_FOR(req.user._id)).populate('academicTerm', 'name').sort({ decidedAt: -1, _id: -1 }).lean(),
    Wallet.findOne({ userId: req.user._id }).lean(),
  ]);
  const charges = await chargesByRequest(requests.map((row) => row._id));
  res.json({
    walletBalance: wallet?.balance ?? 0,
    charges: requests.map((row) => toChargeView(row, charges.get(String(row._id)) ?? null)),
  });
});

// GET /api/extra-hours/me/history - #97
// The signed-in student's payment and deferred-charge history, most recent activity
// first: every charge on which something happened (a payment, a deferral, or any
// gateway attempt), with its settlement option, status, attempts and reversals.
// Returns { history }. Approved requests not yet acted on are in GET /me instead.
export const getMyHistory = endpoint(async (req, res) => {
  const charges = await ExtraHoursCharge.find({
    student: req.user._id,
    $or: [{ settlementStatus: { $ne: 'AWAITING_PAYMENT_CHOICE' } }, { 'attempts.0': { $exists: true } }],
  }).sort({ updatedAt: -1, _id: -1 }).lean();
  const requests = charges.length
    ? await ExtraHoursRequest.find({ _id: { $in: charges.map((row) => row.request) }, student: req.user._id }).populate('academicTerm', 'name').lean()
    : [];
  const byId = new Map(requests.map((row) => [String(row._id), row]));
  res.json({
    history: charges.filter((row) => byId.has(String(row.request))).map((row) => toHistoryView(byId.get(String(row.request)), row)),
  });
});

// GET /api/extra-hours/requests/:requestId - #88
// One approved request of the signed-in student. Anyone else's request, or one that
// is not approved, is reported as not found.
export const getMyCharge = endpoint(async (req, res) => {
  checkId(req.params.requestId);
  const request = await ExtraHoursRequest.findOne({ _id: req.params.requestId, ...APPROVED_FOR(req.user._id) })
    .populate('academicTerm', 'name').lean();
  if (!request) throw paymentError(404, 'EXTRA_HOURS_NOT_FOUND', 'Approved extra-hours request not found');
  const charge = await ExtraHoursCharge.findOne({ request: request._id }).lean();
  res.json({ charge: toChargeView(request, charge) });
});

const payBody = Joi.object({
  method: Joi.string().valid('WALLET', 'GATEWAY').required(),
  returnUrl: Joi.when('method', { is: 'GATEWAY', then: Joi.string().trim().max(2000).required(), otherwise: Joi.forbidden() }),
}).unknown(false);

// POST /api/extra-hours/requests/:requestId/pay - #91
// { method: 'WALLET' } returns { charge, receiptId, walletBalance }.
// { method: 'GATEWAY', returnUrl } returns { redirectUrl, reference, expiresAt, charge };
//   the browser is sent to redirectUrl (Paymob test checkout), which brings it back to
//   returnUrl. Nothing is paid until the return is verified with Paymob.
// 409 INSUFFICIENT_BALANCE, CHOICE_ALREADY_MADE, CHARGE_CANCELLED, PAYMENT_IN_PROGRESS;
// 400 INVALID_RETURN_URL; 502 GATEWAY_UNAVAILABLE; 503 GATEWAY_NOT_CONFIGURED.
export const payMyCharge = endpoint(async (req, res) => {
  checkId(req.params.requestId);
  const { error, value } = payBody.validate(req.body ?? {});
  if (error) throw paymentError(400, 'INVALID_REQUEST', error.details[0].message);
    // A started gateway checkout is not a payment yet, so it notifies nobody (#117).
  if (value.method === 'GATEWAY') return res.json(await startGatewayCheckout(req.params.requestId, req.user, value.returnUrl));
  const paid = await payWithWallet(req.params.requestId, req.user);
  // #117 - after the payment is committed, so a failed notification never undoes it.
  await notifyExtraHoursPaid(req.user._id, paid.charge, paid.receiptId);
  return res.json(paid);
});

const gatewayReturnBody = Joi.object({
  // The `id` query parameter Paymob adds to the return address; optional.
  transactionId: Joi.string().trim().pattern(/^\d{1,20}$/),
}).unknown(false);

const GATEWAY_RESULTS = {
  BLOCKED: (out) => [409, { error: out.block.message, code: out.block.code, charge: out.charge }],
  PAID: (out) => [200, { charge: out.charge, receiptId: out.receiptId }],
  PENDING: (out) => [202, { status: 'PENDING', charge: out.charge, expiresAt: out.expiresAt }],
  FAILED: (out) => [402, { error: 'The gateway payment failed. You can try again or choose another option.', code: 'PAYMENT_FAILED', charge: out.charge }],
  CANCELLED: (out) => [402, { error: 'The gateway payment was cancelled or expired. You can try again or choose another option.', code: 'PAYMENT_CANCELLED', charge: out.charge }],
  DUPLICATE: (out) => [409, { error: 'This request was already settled; the extra gateway payment was recorded for a refund.', code: 'DUPLICATE_PAYMENT', charge: out.charge }],
};

// POST /api/extra-hours/requests/:requestId/gateway-return - #91
// Called when the browser comes back from Paymob. Body {} or { transactionId }.
// 200 { charge, receiptId } paid; 202 { status: 'PENDING', charge, expiresAt } not finished;
// 402 PAYMENT_FAILED / PAYMENT_CANCELLED { charge } (retry allowed, #93);
// 409 DUPLICATE_PAYMENT, NO_GATEWAY_PAYMENT; 400 TRANSACTION_MISMATCH; 502 GATEWAY_UNAVAILABLE.
export const returnFromGateway = endpoint(async (req, res) => {
  checkId(req.params.requestId);
  const { error, value } = gatewayReturnBody.validate(req.body ?? {});
  if (error) throw paymentError(400, 'INVALID_REQUEST', error.details[0].message);
  const out = await verifyGatewayReturn(req.params.requestId, req.user, value.transactionId ?? null);
  // #117 - only when this check confirmed or declined the payment, after it is committed; repeat visits and
  // cancelled (expired), pending or duplicate payments notify nobody.
  if (out.newlyPaid) await notifyExtraHoursPaid(req.user._id, out.charge, out.receiptId);
  if (out.newlyDeclined) await notifyExtraHoursPaymentDeclined(req.user._id, out.charge);
  const [status, body] = GATEWAY_RESULTS[out.result](out);
  res.status(status).json(body);
});

const RECEIPT_NUMBER = /^RCPT-\d{4}-[0-9A-F]{8}$/;

// The signed-in student's own receipt; anyone else's is reported as not found.
export async function loadMyReceipt(receiptNumber, student) {
  if (typeof receiptNumber !== 'string' || !RECEIPT_NUMBER.test(receiptNumber)) {
    throw paymentError(400, 'INVALID_ID', 'Invalid receipt number');
  }
  const charge = await ExtraHoursCharge.findOne({ 'receipt.number': receiptNumber, student: student._id }).lean();
  const request = charge && await ExtraHoursRequest.findOne({ _id: charge.request, student: student._id })
    .populate('academicTerm', 'name').lean();
  if (!request) throw paymentError(404, 'RECEIPT_NOT_FOUND', 'Receipt not found');
  return toReceiptView(request, charge, student);
}

// GET /api/extra-hours/receipts/:receiptId - #94
// { receipt } for a payment receipt (kind PAYMENT) or a deferred-payment confirmation
// (kind DEFERRAL). 400 INVALID_ID, 404 RECEIPT_NOT_FOUND.
export const getMyReceipt = endpoint(async (req, res) => {
  res.json({ receipt: await loadMyReceipt(req.params.receiptId, req.user) });
});

// GET /api/extra-hours/receipts/:receiptId/pdf - #94
// The same receipt as a downloadable PDF. Errors are JSON, as for the view.
export const downloadMyReceipt = endpoint(async (req, res) => {
  const receipt = await loadMyReceipt(req.params.receiptId, req.user);
  const pdf = await createReceiptPdf(receipt);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${receiptFileName(receipt)}.pdf"`);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.send(pdf);
});

// POST /api/extra-hours/requests/:requestId/defer - #92
// No body (or {}): the student confirms the amount goes to the next installment.
// Returns { charge, receiptId } with the DEF reference and installment label.
// 409 CHOICE_ALREADY_MADE, CHARGE_CANCELLED, PAYMENT_IN_PROGRESS.
export const deferMyCharge = endpoint(async (req, res) => {
  checkId(req.params.requestId);
  if (Object.keys(req.body ?? {}).length) throw paymentError(400, 'INVALID_REQUEST', 'Deferring takes no request body');
  const deferred = await deferToNextInstallment(req.params.requestId, req.user);
  // #117 - after the deferral is committed.
  await notifyExtraHoursDeferred(req.user._id, deferred.charge);
  res.json(deferred);
});

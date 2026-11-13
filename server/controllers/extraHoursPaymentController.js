import Joi from 'joi';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import { deferToNextInstallment, payWithWallet, paymentError, startGatewayCheckout, toChargeView } from './extraHoursPaymentService.js';
import { notifyExtraHoursDeferred, notifyExtraHoursPaid } from '../config/notifications.js';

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

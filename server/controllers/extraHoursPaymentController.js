import Joi from 'joi';
import mongoose from 'mongoose';
import ExtraHoursRequest from '../models/extraHoursRequestModel.js';
import ExtraHoursCharge from '../models/extraHoursChargeModel.js';
import Wallet from '../models/walletModel.js';
import { deferToNextInstallment, payWithWallet, paymentError, toChargeView } from './extraHoursPaymentService.js';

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
  // GATEWAY (Paymob) is added with #91's gateway commits.
  method: Joi.string().valid('WALLET').required(),
}).unknown(false);

// POST /api/extra-hours/requests/:requestId/pay - #91
// Body { method: 'WALLET' }. Returns { charge, receiptId, walletBalance }.
// 409 INSUFFICIENT_BALANCE, CHOICE_ALREADY_MADE, CHARGE_CANCELLED, PAYMENT_IN_PROGRESS.
export const payMyCharge = endpoint(async (req, res) => {
  checkId(req.params.requestId);
  const { error } = payBody.validate(req.body ?? {});
  if (error) throw paymentError(400, 'INVALID_REQUEST', error.details[0].message);
  res.json(await payWithWallet(req.params.requestId, req.user));
});

// POST /api/extra-hours/requests/:requestId/defer - #92
// No body (or {}): the student confirms the amount goes to the next installment.
// Returns { charge, receiptId } with the DEF reference and installment label.
// 409 CHOICE_ALREADY_MADE, CHARGE_CANCELLED, PAYMENT_IN_PROGRESS.
export const deferMyCharge = endpoint(async (req, res) => {
  checkId(req.params.requestId);
  if (Object.keys(req.body ?? {}).length) throw paymentError(400, 'INVALID_REQUEST', 'Deferring takes no request body');
  res.json(await deferToNextInstallment(req.params.requestId, req.user));
});

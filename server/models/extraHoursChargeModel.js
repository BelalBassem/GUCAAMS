import mongoose from 'mongoose';

// Settlement of one Coordinator-approved extra-hours request (Mariam, #88, #90-#94, #97-#102).
// Mazen's ExtraHoursRequest keeps the decision and the quote; this record keeps how the
// student settled it: the option, every gateway attempt, the receipt and every reversal.
// History is never deleted. The request's isPaid/paidAt/paymentReference and
// hoursActivated fields are written in the same transaction as this record.
//
// These lists must stay equal to SETTLEMENT_OPTIONS/SETTLEMENT_STATUSES exported by
// controllers/extraHoursRequestController.js (checked by test/extraHoursCharge.test.js).
export const SETTLEMENT_OPTIONS = Object.freeze(['PAY_NOW', 'NEXT_INSTALLMENT']);
export const SETTLEMENT_STATUSES = Object.freeze(['AWAITING_PAYMENT_CHOICE', 'PAID', 'DEFERRED_TO_NEXT_INSTALLMENT', 'FAILED', 'CANCELLED', 'REFUNDED']);
export const PAYMENT_METHODS = Object.freeze(['WALLET', 'GATEWAY']);
export const ATTEMPT_STATUSES = Object.freeze(['OPEN', 'SUCCEEDED', 'FAILED', 'CANCELLED']);
export const RECEIPT_KINDS = Object.freeze(['PAYMENT', 'DEFERRAL']);
export const REVERSAL_KINDS = Object.freeze(['REFUND', 'CANCELLATION']);

const ref = (model, extra = {}) => ({ type: mongoose.Schema.Types.ObjectId, ref: model, ...extra });

// One try at paying. Only the gateway's session id and outcome are kept: never card
// numbers, CVVs or gateway passwords (#91).
const attempt = new mongoose.Schema({
  method: { type: String, enum: PAYMENT_METHODS, required: true },
  status: { type: String, enum: ATTEMPT_STATUSES, required: true },
  // Gateway attempts: our TXN- reference, sent to Paymob as special_reference and echoed
  // back as merchant_order_id; it becomes transactionReference when the attempt succeeds.
  reference: { type: String, trim: true, default: null },
  gatewaySessionId: { type: String, trim: true, default: null }, // Paymob intention id
  gatewayOrderId: { type: String, trim: true, default: null }, // Paymob order id
  gatewayTransactionId: { type: String, trim: true, default: null }, // Paymob transaction id, once known
  walletTransactionId: ref('WalletTransaction', { default: null }),
  failureReason: { type: String, trim: true, maxlength: 500, default: null },
  requiresFinancialReview: { type: Boolean, default: undefined },
  startedAt: { type: Date, required: true },
  completedAt: { type: Date, default: null },
}, { strict: 'throw' });

const reversal = new mongoose.Schema({
  kind: { type: String, enum: REVERSAL_KINDS, required: true },
  amount: { type: Number, required: true, min: 0 },
  note: { type: String, trim: true, maxlength: 1000, default: '' },
  by: {
    user: ref('User', { required: true }),
    fullName: { type: String, required: true },
    email: { type: String, required: true },
    role: { type: String, required: true },
  },
  at: { type: Date, required: true },
  walletTransactionId: ref('WalletTransaction', { default: null }),
}, { strict: 'throw' });

const schema = new mongoose.Schema({
  request: ref('ExtraHoursRequest', { required: true, immutable: true }),
  student: ref('User', { required: true, immutable: true }),
  academicTerm: ref('AcademicTerm', { required: true, immutable: true }),
  // Snapshot of the approved quote; the request's quote is immutable too.
  totalHours: { type: Number, required: true, min: 1, validate: Number.isSafeInteger, immutable: true },
  totalAmount: { type: Number, required: true, min: 0, immutable: true },
  settlementOption: { type: String, enum: [...SETTLEMENT_OPTIONS, null], default: null },
  settlementStatus: { type: String, enum: SETTLEMENT_STATUSES, default: 'AWAITING_PAYMENT_CHOICE', required: true },
  paymentMethod: { type: String, enum: [...PAYMENT_METHODS, null], default: null },
  transactionReference: { type: String, trim: true, default: null },
  deferredChargeReference: { type: String, trim: true, default: null },
  // #92: the label comes from the season order (Winter Y -> Spring Y+1, otherwise
  // Winter Y); the term is linked only when that term already exists (Mariam, 13 Nov 2026).
  installment: {
    type: new mongoose.Schema({
      academicTerm: ref('AcademicTerm', { default: null }),
      label: { type: String, required: true },
    }, { _id: false, strict: 'throw' }),
    default: null,
  },
  attempts: { type: [attempt], default: [] },
  receipt: {
    type: new mongoose.Schema({
      number: { type: String, required: true },
      kind: { type: String, enum: RECEIPT_KINDS, required: true },
      issuedAt: { type: Date, required: true },
    }, { _id: false, strict: 'throw' }),
    default: null,
  },
  settledAt: { type: Date, default: null },
  reversals: { type: [reversal], default: [] },
}, { strict: 'throw', timestamps: true });

schema.index({ request: 1 }, { unique: true, name: 'one_charge_per_extra_hours_request' });
schema.index({ student: 1, createdAt: -1 });
for (const field of ['transactionReference', 'deferredChargeReference', 'receipt.number']) {
  schema.index({ [field]: 1 }, { unique: true, partialFilterExpression: { [field]: { $type: 'string' } } });
}

export default mongoose.model('ExtraHoursCharge', schema, 'ExtraHoursCharge');

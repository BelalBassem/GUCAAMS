import apiClient, { ApiError } from './apiClient.js'
import { toStatus } from './authService.js'

// An advising student settles approved extra hours: pay now (wallet or the
// Paymob test gateway) or defer to the next installment. /extra-hours and
// /extra-hours/receipts/:requestId (Loay, 88, 90-94, 97).
//
// Contract status: agreed with Mariam, read from
// server/controllers/extraHoursPaymentController.js and extraHoursPaymentService.js.
// Always calls the server; advising students only, and only their own approved
// requests. The charge's public id IS the extra-hours request id. No card data is
// ever stored or sent by the app.
//
// Rules the server enforces: a request stays Awaiting Payment Choice until an
// option is confirmed; a wallet payment needs the whole amount (no split); deferring
// activates the hours at once, charges nothing now and is never also charged; a
// failed or cancelled gateway payment opens every option again; while a gateway
// checkout is open (30 minutes) the other options are refused.
//
// Gateway status (14 Nov 2026): startGatewayPayment reaches Paymob, but the return
// verification that marks the charge Paid is Mariam's PR #161, not yet on main, and
// the server also needs CLIENT_URL and PAYMOB_* settings (503 GATEWAY_NOT_CONFIGURED
// without them). Until then a gateway payment never becomes Paid (91 gateway, 93).
//
//   charge:
//     { id (= requestId), requestId, chargeId | null, termName,
//       courses: [{ courseId, code, name, creditHours, hours, repeated, pricePerHour, subtotal }],
//       totalHours, totalAmount, approval: { note, decidedAt },
//       settlementOption ('PAY_NOW' | 'NEXT_INSTALLMENT' | null),
//       settlementStatus (SETTLEMENT_STATUS),
//       paymentMethod ('WALLET' | 'GATEWAY' | null),
//       transactionReference, deferredChargeReference, installment ('Spring 2027'),   null when not applicable
//       receiptId ('RCPT-2026-...') | null, settledAt | null, createdAt }
//
// Errors are { error, code }: 400 INVALID_ID; 404 EXTRA_HOURS_NOT_FOUND; 409
// INSUFFICIENT_BALANCE, CHOICE_ALREADY_MADE, CHARGE_CANCELLED, PAYMENT_IN_PROGRESS
// (with expiresAt), NEXT_INSTALLMENT_UNAVAILABLE; 400 INVALID_RETURN_URL;
// 502 GATEWAY_UNAVAILABLE; 503 GATEWAY_NOT_CONFIGURED.

export const PAYMENT_ERRORS = {
  INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE',
  CHOICE_ALREADY_MADE: 'CHOICE_ALREADY_MADE',
  CHARGE_CANCELLED: 'CHARGE_CANCELLED',
  PAYMENT_IN_PROGRESS: 'PAYMENT_IN_PROGRESS',
  NEXT_INSTALLMENT_UNAVAILABLE: 'NEXT_INSTALLMENT_UNAVAILABLE',
  GATEWAY_UNAVAILABLE: 'GATEWAY_UNAVAILABLE',
  GATEWAY_NOT_CONFIGURED: 'GATEWAY_NOT_CONFIGURED',
}

// Also used by financialService for staff records, which add student and reversals.
export function toCharge(charge) {
  return {
    id: String(charge.id ?? charge._id),
    requestId: charge.requestId ? String(charge.requestId) : null,
    chargeId: charge.chargeId ? String(charge.chargeId) : null,
    student: charge.student ? { ...charge.student, id: String(charge.student.id ?? charge.student._id) } : null,
    termName: charge.termName ?? '',
    courses: charge.courses ?? [],
    totalHours: charge.totalHours,
    totalAmount: charge.totalAmount,
    approval: charge.approval ?? null,
    settlementOption: charge.settlementOption ?? null,
    settlementStatus: toStatus(charge.settlementStatus),
    paymentMethod: charge.paymentMethod ?? null,
    transactionReference: charge.transactionReference ?? null,
    deferredChargeReference: charge.deferredChargeReference ?? null,
    installment: charge.installment ?? null,
    receiptId: charge.receiptId ? String(charge.receiptId) : null,
    createdAt: charge.createdAt ?? null,
    settledAt: charge.settledAt ?? null,
    reversals: (charge.reversals ?? []).map((reversal) => ({ ...reversal, id: String(reversal._id ?? reversal.id) })),
  }
}

// GET /extra-hours/me   (reqs 88, 97)
// Every approved request of the signed-in student, newest first, with its settlement:
// the open ones and the payment / deferred-charge history.
// Server:   { walletBalance, charges: [charge] }
export async function getMyCharges() {
  const { data } = await apiClient.get('/extra-hours/me')
  return { walletBalance: data.walletBalance ?? 0, charges: data.charges.map(toCharge) }
}

// GET /extra-hours/requests/:requestId   (req 88)
// Server:   { charge }
// Errors:   404 EXTRA_HOURS_NOT_FOUND (not approved, or another student's)
export async function getMyCharge(requestId) {
  const { data } = await apiClient.get(`/extra-hours/requests/${requestId}`)
  return toCharge(data.charge)
}

// POST /extra-hours/requests/:requestId/pay   { method: 'WALLET' }   (reqs 90, 91)
// Debits the whole amount, marks it Paid and activates the hours in one step.
// Server:   { charge, receiptId, walletBalance }
// Errors:   409 INSUFFICIENT_BALANCE, CHOICE_ALREADY_MADE, CHARGE_CANCELLED, PAYMENT_IN_PROGRESS
export async function payWithWallet(requestId) {
  const { data } = await apiClient.post(`/extra-hours/requests/${requestId}/pay`, { method: 'WALLET' })
  return { charge: toCharge(data.charge), receiptId: data.receiptId ?? null, walletBalance: data.walletBalance }
}

// POST /extra-hours/requests/:requestId/pay   { method: 'GATEWAY', returnUrl }   (reqs 91, 93)
// returnUrl must be a page of this app (the server's CLIENT_URL origin). The browser is
// sent to redirectUrl (Paymob test checkout), which brings it back to returnUrl. Nothing
// is paid until the return is verified; see "Gateway status" above.
// Server:   { redirectUrl, reference, expiresAt, charge }
// Errors:   400 INVALID_RETURN_URL; 409 as payWithWallet; 502 GATEWAY_UNAVAILABLE;
//           503 GATEWAY_NOT_CONFIGURED
export async function startGatewayPayment(requestId, returnUrl) {
  const { data } = await apiClient.post(`/extra-hours/requests/${requestId}/pay`, { method: 'GATEWAY', returnUrl })
  return { redirectUrl: data.redirectUrl, reference: data.reference, expiresAt: data.expiresAt, charge: toCharge(data.charge) }
}

// POST /extra-hours/requests/:requestId/defer   (no body)   (req 92)
// The amount goes on the next installment (Winter Y -> Spring Y+1, otherwise Winter Y);
// the hours activate now; the wallet and gateway are never touched.
// Server:   { charge, receiptId }
// Errors:   409 CHOICE_ALREADY_MADE, CHARGE_CANCELLED, PAYMENT_IN_PROGRESS, NEXT_INSTALLMENT_UNAVAILABLE
export async function deferCharge(requestId) {
  const { data } = await apiClient.post(`/extra-hours/requests/${requestId}/defer`)
  return { charge: toCharge(data.charge), receiptId: data.receiptId ?? null }
}

// The receipt or deferral confirmation of one request (req 94), built from its charge:
// the server has no separate receipts endpoint. /extra-hours/receipts/:requestId.
//   receipt:
//     { id ('RCPT-...'), kind ('PAYMENT' | 'DEFERRAL'), requestId, termName, courses, totalHours,
//       totalAmount, paymentMethod, transactionReference, deferredChargeReference, installment,
//       status (SETTLEMENT_STATUS), confirmedAt }   a DEFERRAL is never labelled as paid
// Errors:   404 EXTRA_HOURS_NOT_FOUND; NO_RECEIPT (404) when no option is confirmed yet
export async function getReceipt(requestId) {
  const charge = await getMyCharge(requestId)
  if (!charge.receiptId) {
    throw new ApiError({ message: 'No payment or deferral has been confirmed for this request yet.', status: 404, code: 'NO_RECEIPT' })
  }
  return {
    id: charge.receiptId,
    kind: charge.settlementOption === 'NEXT_INSTALLMENT' ? 'DEFERRAL' : 'PAYMENT',
    requestId: charge.requestId,
    termName: charge.termName,
    courses: charge.courses,
    totalHours: charge.totalHours,
    totalAmount: charge.totalAmount,
    paymentMethod: charge.paymentMethod,
    transactionReference: charge.transactionReference,
    deferredChargeReference: charge.deferredChargeReference,
    installment: charge.installment,
    status: charge.settlementStatus,
    confirmedAt: charge.settledAt,
  }
}

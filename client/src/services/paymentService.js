import apiClient, { ApiError } from './apiClient.js'
import { toStatus } from './authService.js'

// An advising student settles approved extra hours: pay now (wallet or the
// Paymob test gateway) or defer to the next installment. /extra-hours and
// /extra-hours/receipts/:receiptId (Loay, 88, 90-94, 97).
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
// Gateway (91, 93): Paymob test checkout. The browser leaves for redirectUrl and comes back
// to returnUrl, which must be a page of this app (the server's CLIENT_URL origin); the page
// then calls confirmGatewayPayment. Without CLIENT_URL and PAYMOB_* in server/.env the
// server answers 503 GATEWAY_NOT_CONFIGURED.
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
  CANCELLATION_PENDING: 'CANCELLATION_PENDING',
  REQUEST_CANCELLED: 'REQUEST_CANCELLED',
  PAYMENT_REVIEW_REQUIRED: 'PAYMENT_REVIEW_REQUIRED',
  PAYMENT_IN_PROGRESS: 'PAYMENT_IN_PROGRESS',
  NEXT_INSTALLMENT_UNAVAILABLE: 'NEXT_INSTALLMENT_UNAVAILABLE',
  GATEWAY_UNAVAILABLE: 'GATEWAY_UNAVAILABLE',
  GATEWAY_NOT_CONFIGURED: 'GATEWAY_NOT_CONFIGURED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  PAYMENT_CANCELLED: 'PAYMENT_CANCELLED',
  DUPLICATE_PAYMENT: 'DUPLICATE_PAYMENT',
  NO_GATEWAY_PAYMENT: 'NO_GATEWAY_PAYMENT',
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
    settlementBlock: charge.settlementBlock ?? null,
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
// is paid until the return is verified by confirmGatewayPayment.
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

// POST /extra-hours/requests/:requestId/gateway-return   (reqs 91, 93)
// Call when the browser comes back from Paymob to returnUrl. Paymob adds ?id=<transaction id>;
// pass it as transactionId when present.
// Request:  {} or { transactionId }
// Server:   200 { charge, receiptId } paid; 202 { status: 'PENDING', charge, expiresAt } not finished yet
// Returns:  { result: 'PAID' | 'PENDING', charge, receiptId | null, expiresAt | null }
// Errors:   402 PAYMENT_FAILED / PAYMENT_CANCELLED (details.charge; every option opens again, 93);
//           409 DUPLICATE_PAYMENT (already settled; the extra payment is recorded for a refund),
//           NO_GATEWAY_PAYMENT; 400 TRANSACTION_MISMATCH; 502 GATEWAY_UNAVAILABLE
export async function confirmGatewayPayment(requestId, transactionId = null) {
  const response = await apiClient.post(`/extra-hours/requests/${requestId}/gateway-return`, transactionId ? { transactionId: String(transactionId) } : {})
  const { data } = response
  return {
    result: response.status === 202 ? 'PENDING' : 'PAID',
    charge: toCharge(data.charge),
    receiptId: data.receiptId ?? null,
    expiresAt: data.expiresAt ?? null,
  }
}

// GET /extra-hours/me/history   (req 97)
// Every charge on which something happened (paid, deferred, or any gateway attempt), most
// recent activity first. Approved requests not acted on yet are only in getMyCharges.
// Server:   { history: [charge + { receiptKind, updatedAt, attempts: [{ method, status, reference,
//             gatewayTransactionId, failureReason, startedAt, completedAt }], reversals: [{ kind, amount,
//             note, byRole, at }] }] }
export async function getMyPaymentHistory() {
  const { data } = await apiClient.get('/extra-hours/me/history')
  return data.history.map((entry) => ({ ...toCharge(entry), receiptKind: entry.receiptKind ?? null, updatedAt: entry.updatedAt ?? null, attempts: entry.attempts ?? [] }))
}

// GET /extra-hours/receipts/:receiptId   (req 94)   receiptId is the receipt number 'RCPT-2026-...'
// A payment receipt (kind PAYMENT) or a deferred-payment confirmation (kind DEFERRAL), which
// is never labelled as paid: it has no payment method or transaction reference, and amountDue.
// Server:   { receipt: { id, receiptNumber, kind, title, issuedAt, confirmedAt, chargeId, requestId,
//             student: { fullName, studentId, email }, termName, courses, totalHours, totalAmount,
//             currency, status, settlementOption, paymentMethod, transactionReference,
//             gatewayTransactionId, deferredChargeReference, installment, amountDue, statement } }
// Errors:   400 INVALID_ID; 404 RECEIPT_NOT_FOUND (also another student's receipt)
export async function getReceipt(receiptId) {
  const { data } = await apiClient.get(`/extra-hours/receipts/${encodeURIComponent(receiptId)}`)
  return { ...data.receipt, status: toStatus(data.receipt.status) }
}

// GET /extra-hours/receipts/:receiptId/pdf   (req 94)
// Returns:  a PDF Blob to save; the page names the file after the receipt number.
// Errors:   as getReceipt. They arrive as a Blob too, so the server's JSON reason is read back here.
export async function downloadReceiptPdf(receiptId) {
  try {
    const { data } = await apiClient.get(`/extra-hours/receipts/${encodeURIComponent(receiptId)}/pdf`, { responseType: 'blob' })
    return data
  } catch (error) {
    const blob = error.cause?.response?.data
    if (!(blob instanceof Blob)) throw error
    const body = await blob.text().then(JSON.parse).catch(() => null)
    throw body?.error ? new ApiError({ message: body.error, status: error.status, code: body.code ?? null, details: body, cause: error.cause }) : error
  }
}

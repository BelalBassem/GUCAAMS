import * as fake from '../mocks/payments.js'
import apiClient, { mockOr } from './apiClient.js'
import { toStatus } from './authService.js'

// An advising student settles approved extra hours: pay now (wallet or the
// sandbox gateway) or defer to the next installment. /extra-hours and
// /extra-hours/receipts/:receiptId (Loay, 88, 90-94, 97).
//
// Contract status: PROPOSED with Mariam, not agreed. Answers from
// mocks/payments.js while VITE_USE_MOCKS=true. Dummy amounts only; no card
// data is ever stored or sent by the app.
//
// Rules: a wallet payment needs the whole amount in the wallet (no split);
// deferring activates the hours at once and charges nothing now; a failed or
// cancelled gateway payment can be retried; a deferred charge is never also
// charged.
//
//   charge:
//     { id, requestId, termName,
//       courses: [{ courseId, code, name, hours, repeated, pricePerHour, subtotal }],
//       totalHours, totalAmount,
//       settlementOption ('PAY_NOW' | 'NEXT_INSTALLMENT' | null),
//       settlementStatus (SETTLEMENT_STATUS),
//       paymentMethod ('WALLET' | 'GATEWAY' | null),
//       transactionReference, deferredChargeReference, installment,   null when not applicable
//       receiptId | null, createdAt, settledAt | null }
//   receipt:
//     { id, kind ('PAYMENT' | 'DEFERRAL'), chargeId, requestId, student, termName, courses, totalHours,
//       totalAmount, paymentMethod, transactionReference, deferredChargeReference, installment,
//       status (SETTLEMENT_STATUS), confirmedAt }   a DEFERRAL is never labelled as paid

export function toCharge(charge) {
  return {
    id: String(charge._id ?? charge.id),
    requestId: charge.requestId ? String(charge.requestId) : null,
    student: charge.student ? { ...charge.student, id: String(charge.student.id ?? charge.student._id) } : null,
    termName: charge.termName ?? '',
    courses: charge.courses ?? [],
    totalHours: charge.totalHours,
    totalAmount: charge.totalAmount,
    settlementOption: charge.settlementOption ?? null,
    settlementStatus: toStatus(charge.settlementStatus),
    paymentMethod: charge.paymentMethod ?? null,
    transactionReference: charge.transactionReference ?? null,
    deferredChargeReference: charge.deferredChargeReference ?? null,
    installment: charge.installment ?? null,
    receiptId: charge.receiptId ? String(charge.receiptId) : null,
    createdAt: charge.createdAt,
    settledAt: charge.settledAt ?? null,
    reversals: (charge.reversals ?? []).map((reversal) => ({ ...reversal, id: String(reversal._id ?? reversal.id) })),
  }
}

const settled = (data) => ({ charge: toCharge(data.charge), receiptId: data.receiptId ? String(data.receiptId) : null })

// GET /extra-hours/me   (req 88)
// The signed-in student's charges, newest first: the open one and the history.
// Server:   { walletBalance, charges: [charge] }
// Returns:  { walletBalance, charges: [charge] }
export async function getMyCharges() {
  const data = await mockOr(() => fake.listMyCharges(), () => apiClient.get('/extra-hours/me'))
  return { walletBalance: data.walletBalance, charges: data.charges.map(toCharge) }
}

// POST /extra-hours/charges/:id/defer   (reqs 92, 93)
// Hours activate now; the amount goes on the next installment.
// Server:   { charge, receiptId }
// Errors:   409 CHOICE_ALREADY_MADE
export async function deferCharge(chargeId) {
  return settled(await mockOr(() => fake.deferCharge(chargeId), () => apiClient.post(`/extra-hours/charges/${chargeId}/defer`)))
}

// POST /extra-hours/charges/:id/pay   { method: 'WALLET' }   (req 90)
// Server:   { charge, receiptId }
// Errors:   409 INSUFFICIENT_BALANCE, CHOICE_ALREADY_MADE
export async function payWithWallet(chargeId) {
  return settled(await mockOr(() => fake.payCharge(chargeId, { method: 'WALLET' }), () => apiClient.post(`/extra-hours/charges/${chargeId}/pay`, { method: 'WALLET' })))
}

// POST /extra-hours/charges/:id/pay   { method: 'GATEWAY', returnUrl }   (reqs 91, 97)
// The browser goes to the sandbox gateway, which sends it back to returnUrl
// with ?chargeId=&sessionId=. Then call confirmGatewayPayment.
// Server:   { redirectUrl }
// Returns:  the address to send the browser to
// Errors:   409 CHOICE_ALREADY_MADE
export async function startGatewayPayment(chargeId, returnUrl) {
  const data = await mockOr(() => fake.payCharge(chargeId, { method: 'GATEWAY', returnUrl }), () => apiClient.post(`/extra-hours/charges/${chargeId}/pay`, { method: 'GATEWAY', returnUrl }))
  return data.redirectUrl
}

// POST /extra-hours/charges/:id/gateway-return   (reqs 91, 97)
// Request:  { sessionId }   from the return address
// Server:   { charge, receiptId }
// Errors:   402 PAYMENT_FAILED (the charge is now FAILED and can be retried)
//           With mocks on, a sessionId containing "fail" fails.
export async function confirmGatewayPayment(chargeId, sessionId) {
  return settled(await mockOr(() => fake.confirmGateway(chargeId, sessionId), () => apiClient.post(`/extra-hours/charges/${chargeId}/gateway-return`, { sessionId })))
}

// GET /extra-hours/receipts/:id   (req 94)
// Server:   { receipt }
// Returns:  receipt
export async function getReceipt(receiptId) {
  const { receipt } = await mockOr(() => fake.getReceipt(receiptId), () => apiClient.get(`/extra-hours/receipts/${receiptId}`))
  return { ...receipt, id: String(receipt._id ?? receipt.id), status: toStatus(receipt.status) }
}

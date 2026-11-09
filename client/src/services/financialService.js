import * as fake from '../mocks/payments.js'
import apiClient, { mockOr } from './apiClient.js'
import { toCharge } from './paymentService.js'

// Financial records of extra-hours charges, for Coordinators and
// Administrators: list, detail, refund or cancel, export.
// /financial-records and /financial-records/:recordId (Loay, 98-102, 127).
//
// Contract status: PROPOSED with Mariam, not agreed. Answers from
// mocks/payments.js while VITE_USE_MOCKS=true.
//
// Rules: a paid amount is refunded to the student's wallet once; an unpaid
// deferred charge is cancelled with no wallet credit; every reversal is kept.
//
//   record: a charge (see paymentService.js) with
//     student: { id, fullName, studentId, email },
//     reversals: [{ id, kind ('REFUND' | 'CANCELLATION'), amount, note, by: { fullName, role }, at,
//                   walletTransactionId | null }]
//   Every charge where a choice was made is a record: Paid, Deferred, Failed,
//   Cancelled, Refunded.

// GET /financial-records   (reqs 98, 99, 127)
// Pages search, filter by date range, option and status, and export in the browser.
// Server:   { records: [charge] }, newest first
// Returns:  [record]
export async function getFinancialRecords() {
  const data = await mockOr(() => fake.listRecords(), () => apiClient.get('/financial-records'))
  return data.records.map(toCharge)
}

// GET /financial-records/:id   (req 100)
// Server:   { record }
// Returns:  record
export async function getFinancialRecord(recordId) {
  const data = await mockOr(() => fake.getRecord(recordId), () => apiClient.get(`/financial-records/${recordId}`))
  return toCharge(data.record)
}

// POST /financial-records/:id/refund   (req 101)
// Request:  { note }
// Server:   { record }   status REFUNDED, a REFUND reversal added, the wallet credited
// Errors:   409 ALREADY_REFUNDED, NOT_REFUNDABLE (not a paid charge)
export async function refundRecord(recordId, { note }) {
  const data = await mockOr(() => fake.refundRecord(recordId, note), () => apiClient.post(`/financial-records/${recordId}/refund`, { note }))
  return toCharge(data.record)
}

// POST /financial-records/:id/cancel   (req 102)
// Request:  { note }
// Server:   { record }   status CANCELLED, a CANCELLATION reversal added, no wallet credit
// Errors:   409 ALREADY_CANCELLED, NOT_CANCELLABLE (not an unpaid deferred charge)
export async function cancelDeferredCharge(recordId, { note }) {
  const data = await mockOr(() => fake.cancelRecord(recordId, note), () => apiClient.post(`/financial-records/${recordId}/cancel`, { note }))
  return toCharge(data.record)
}

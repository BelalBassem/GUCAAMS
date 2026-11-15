import * as fake from '../mocks/payments.js'
import apiClient, { mockOr } from './apiClient.js'
import { toCharge } from './paymentService.js'

// Financial records of extra-hours charges, for Coordinators and Administrators:
// list, search, filters, detail, export, refund or cancel.
// /financial-records and /financial-records/:recordId (Loay, 98-102, 127).
//
// Contract status: list and detail agreed with Mariam, read from
// server/controllers/financialRecordController.js (15 Nov 2026); they always call the server.
// Refund and cancel (102) are still PROPOSED: the server has no route yet, so they answer
// from mocks/payments.js while VITE_USE_MOCKS=true and fail otherwise. Keep their buttons
// off until Mariam delivers 102.
//
// A record is the charge of one approved request on which the student made a choice:
// Paid, Deferred, Failed, Cancelled or Refunded (never Awaiting Payment Choice). Its id is
// the extra-hours request id, as on the student side.
//
//   record (list row, 98):
//     a charge (see paymentService.js) + { student: { id, fullName, studentId, email },
//       recordDate }   when the current status came about: the reversal, else the settlement,
//                      else the last gateway attempt
//   record detail (101): + { courses, approval, receipt: { number, kind, issuedAt } | null,
//       attempts: [{ method, status, reference, gatewaySessionId, gatewayOrderId, gatewayTransactionId,
//                    walletTransactionId, failureReason, startedAt, completedAt }],
//       reversals: [{ id, kind, amount, note, by: { fullName, email, role }, at, walletTransactionId }],
//       updatedAt }

export function toRecord(record) {
  return {
    ...toCharge(record),
    student: record.student ? { ...record.student, id: record.student.id ? String(record.student.id) : null } : null,
    recordDate: record.recordDate ?? null,
    receipt: record.receipt ?? null,
    attempts: record.attempts ?? [],
    updatedAt: record.updatedAt ?? null,
  }
}

// GET /financial-records   (reqs 98-100, 127)
// Request:  params { search (student ID, whole 24-character request ID, transaction reference or
//                    deferred-charge reference; literal, case-insensitive),
//                    settlementOption (PAY_NOW | NEXT_INSTALLMENT), status (PAID | DEFERRED_TO_NEXT_INSTALLMENT |
//                    FAILED | CANCELLED | REFUNDED), fromDate, toDate (YYYY-MM-DD, inclusive Cairo days of recordDate) }
//           all optional; empty values are dropped
// Server:   { records: [record], total }, newest recordDate first. Every match is returned (no
//           pages), so exporting the returned rows (127) exports exactly what is shown.
// Errors:   400 INVALID_QUERY (an unknown value, or fromDate after toDate)
export async function getFinancialRecords(filters = {}) {
  const params = Object.fromEntries(Object.entries(filters).filter(([, value]) => value != null && value !== ''))
  const { data } = await apiClient.get('/financial-records', { params })
  return { records: data.records.map(toRecord), total: data.total ?? data.records.length }
}

// GET /financial-records/:recordId   (req 101)   recordId is the extra-hours request id
// Server:   { record }   the detail
// Errors:   400 INVALID_ID; 404 RECORD_NOT_FOUND
export async function getFinancialRecord(recordId) {
  const { data } = await apiClient.get(`/financial-records/${recordId}`)
  return toRecord(data.record)
}

// POST /financial-records/:id/refund   (req 102)   PROPOSED, not on the server yet
// Request:  { note }
// Server:   { record }   status REFUNDED, a REFUND reversal added, the wallet credited
// Errors:   409 ALREADY_REFUNDED, NOT_REFUNDABLE (not a paid charge)
export async function refundRecord(recordId, { note }) {
  const data = await mockOr(() => fake.refundRecord(recordId, note), () => apiClient.post(`/financial-records/${recordId}/refund`, { note }))
  return toRecord(data.record)
}

// POST /financial-records/:id/cancel   (req 102)   PROPOSED, not on the server yet
// Request:  { note }
// Server:   { record }   status CANCELLED, a CANCELLATION reversal added, no wallet credit
// Errors:   409 ALREADY_CANCELLED, NOT_CANCELLABLE (not an unpaid deferred charge)
export async function cancelDeferredCharge(recordId, { note }) {
  const data = await mockOr(() => fake.cancelRecord(recordId, note), () => apiClient.post(`/financial-records/${recordId}/cancel`, { note }))
  return toRecord(data.record)
}

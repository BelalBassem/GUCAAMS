import { actor, ME_ADVISING, nextId, now, refuse, studentRef } from './mockServer.js'
import { createInitialWallet } from './wallet.js'

// Fake extra-hours charges, payments, receipts and financial records
// (services/paymentService.js and services/financialService.js, Mariam).
// A charge is created when a Coordinator approves an extra-hours request
// (mocks/extraHours.js calls createCharge).

const wallet = { balance: createInitialWallet().balance }

const line = (courseId, code, name, hours, repeated) => {
  const pricePerHour = repeated ? 1000 : 800
  return { courseId, code, name, hours, repeated, pricePerHour, subtotal: hours * pricePerHour }
}

const charge = (id, requestId, studentId, lines, extra) => ({
  _id: id,
  requestId,
  student: studentRef(studentId),
  termName: 'Winter 2026',
  courses: lines,
  totalHours: lines.reduce((sum, item) => sum + item.hours, 0),
  totalAmount: lines.reduce((sum, item) => sum + item.subtotal, 0),
  settlementOption: null,
  settlementStatus: 'AWAITING_PAYMENT_CHOICE',
  paymentMethod: null,
  transactionReference: null,
  deferredChargeReference: null,
  installment: null,
  receiptId: null,
  createdAt: '2026-10-14T12:00:00+03:00',
  settledAt: null,
  reversals: [],
  ...extra,
})

const CHARGES = [
  charge('ch-101', 'xh-101', ME_ADVISING, [line('c-huma501', 'HUMA 501', 'Critical Thinking', 2, false)], {}),
  charge('ch-090', 'xh-090', ME_ADVISING, [line('c-csen301', 'CSEN 301', 'Data Structures and Algorithms', 1, true)], {
    termName: 'Spring 2026', settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'WALLET', transactionReference: 'TXN-2026-04411', receiptId: 'rc-090', createdAt: '2026-03-02T10:00:00+03:00', settledAt: '2026-03-03T09:12:00+03:00',
  }),
  charge('ch-095', 'xh-095', 'stu-draft', [line('c-csen503', 'CSEN 503', 'Computer Networks', 3, false)], {
    settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', deferredChargeReference: 'DEF-2026-0310', installment: 'Spring 2027, first installment', receiptId: 'rc-095', createdAt: '2026-10-09T11:00:00+03:00', settledAt: '2026-10-09T15:40:00+03:00',
  }),
  charge('ch-080', 'xh-080', 'stu-draft', [line('c-dmet502', 'DMET 502', 'Computer Graphics', 2, true)], {
    termName: 'Spring 2026', settlementOption: 'PAY_NOW', settlementStatus: 'REFUNDED', paymentMethod: 'GATEWAY', transactionReference: 'TXN-2026-03118', receiptId: 'rc-080', createdAt: '2026-02-20T10:00:00+03:00', settledAt: '2026-02-20T10:20:00+03:00',
    reversals: [{ _id: 'rv-080', kind: 'REFUND', amount: 2000, note: 'Course cancelled by the faculty.', by: { fullName: 'Dr. Karim Nabil', role: 'COORDINATOR' }, at: '2026-03-10T13:00:00+03:00', walletTransactionId: 'wallet-tx-001' }],
  }),
  charge('ch-085', 'xh-085', 'stu-none', [line('c-huma501', 'HUMA 501', 'Critical Thinking', 2, false)], {
    termName: 'Spring 2026', settlementOption: 'PAY_NOW', settlementStatus: 'FAILED', paymentMethod: 'GATEWAY', createdAt: '2026-03-05T10:00:00+03:00', settledAt: '2026-03-05T10:05:00+03:00',
  }),
]

const find = (chargeId) => CHARGES.find((item) => item._id === chargeId) ?? refuse(404, 'NOT_FOUND', 'This charge does not exist.')
const reference = (prefix) => `${prefix}-2026-${String(Math.floor(Math.random() * 90000) + 10000)}`

// ---- Used by mocks/extraHours.js
export function createCharge(requestId, studentId, lines) {
  CHARGES.unshift(charge(nextId('ch'), requestId, studentId, lines, { createdAt: now() }))
}
export const chargeForRequest = (requestId) => CHARGES.find((item) => item.requestId === requestId) ?? null

// ---- Student (Advising Student, own charges)
export function listMyCharges() {
  return { walletBalance: wallet.balance, charges: CHARGES.filter((item) => item.student.id === ME_ADVISING) }
}

const OPEN = ['AWAITING_PAYMENT_CHOICE', 'FAILED', 'CANCELLED']
function requireOpen(item) {
  if (item.settlementStatus === 'CANCELLED' && item.settlementOption === 'NEXT_INSTALLMENT') refuse(409, 'CHARGE_CANCELLED', 'This deferred charge was cancelled by the faculty.')
  if (!OPEN.includes(item.settlementStatus)) refuse(409, 'CHOICE_ALREADY_MADE', 'A payment choice was already made for this charge.')
}

function settle(item, fields) {
  Object.assign(item, { settledAt: now(), receiptId: item.receiptId ?? nextId('rc'), ...fields })
  return { charge: item, receiptId: item.receiptId }
}

export function deferCharge(chargeId) {
  const item = find(chargeId)
  requireOpen(item)
  return settle(item, { settlementOption: 'NEXT_INSTALLMENT', settlementStatus: 'DEFERRED_TO_NEXT_INSTALLMENT', paymentMethod: null, deferredChargeReference: reference('DEF'), installment: 'Spring 2027, first installment' })
}

export function payCharge(chargeId, { method, returnUrl }) {
  const item = find(chargeId)
  requireOpen(item)
  if (method === 'WALLET') {
    if (wallet.balance < item.totalAmount) refuse(409, 'INSUFFICIENT_BALANCE', `Your wallet has EGP ${wallet.balance.toLocaleString('en-US')}; this charge is EGP ${item.totalAmount.toLocaleString('en-US')}. A payment can't be split.`)
    wallet.balance -= item.totalAmount
    return settle(item, { settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'WALLET', transactionReference: reference('TXN') })
  }
  // Sandbox gateway: the fake "gateway" sends the browser straight back.
  // Change sessionId to one containing "fail" in the address to try a failed payment.
  const separator = returnUrl.includes('?') ? '&' : '?'
  return { redirectUrl: `${returnUrl}${separator}chargeId=${encodeURIComponent(chargeId)}&sessionId=sandbox-ok-${Date.now()}` }
}

export function confirmGateway(chargeId, sessionId) {
  const item = find(chargeId)
  if (item.settlementStatus === 'PAID') return { charge: item, receiptId: item.receiptId }
  if (String(sessionId).includes('fail')) {
    Object.assign(item, { settlementOption: 'PAY_NOW', settlementStatus: 'FAILED', paymentMethod: 'GATEWAY', settledAt: now() })
    refuse(402, 'PAYMENT_FAILED', 'The payment was declined by the gateway. Nothing was charged; you can try again.')
  }
  return settle(item, { settlementOption: 'PAY_NOW', settlementStatus: 'PAID', paymentMethod: 'GATEWAY', transactionReference: reference('TXN') })
}

export function getReceipt(receiptId) {
  const item = CHARGES.find((entry) => entry.receiptId === receiptId) ?? refuse(404, 'NOT_FOUND', 'This receipt does not exist.')
  const deferred = item.settlementOption === 'NEXT_INSTALLMENT'
  return {
    receipt: {
      _id: receiptId,
      kind: deferred ? 'DEFERRAL' : 'PAYMENT',
      chargeId: item._id,
      requestId: item.requestId,
      student: item.student,
      termName: item.termName,
      courses: item.courses,
      totalHours: item.totalHours,
      totalAmount: item.totalAmount,
      paymentMethod: item.paymentMethod,
      transactionReference: item.transactionReference,
      deferredChargeReference: item.deferredChargeReference,
      installment: item.installment,
      status: item.settlementStatus,
      confirmedAt: item.settledAt,
    },
  }
}

// ---- Financial records (Coordinator, Administrator): every charge with a choice made.
export function listRecords() {
  return { records: CHARGES.filter((item) => item.settlementStatus !== 'AWAITING_PAYMENT_CHOICE') }
}

export function getRecord(recordId) {
  return { record: find(recordId) }
}

export function refundRecord(recordId, note) {
  const item = find(recordId)
  if (item.settlementStatus === 'REFUNDED') refuse(409, 'ALREADY_REFUNDED', 'This payment was already refunded.')
  if (item.settlementStatus !== 'PAID') refuse(409, 'NOT_REFUNDABLE', 'Only a paid charge can be refunded.')
  if (item.student.id === ME_ADVISING) wallet.balance += item.totalAmount
  item.settlementStatus = 'REFUNDED'
  item.reversals.push({ _id: nextId('rv'), kind: 'REFUND', amount: item.totalAmount, note, by: actor(), at: now(), walletTransactionId: nextId('wallet-tx') })
  return { record: item }
}

export function cancelRecord(recordId, note) {
  const item = find(recordId)
  if (item.settlementStatus === 'CANCELLED') refuse(409, 'ALREADY_CANCELLED', 'This deferred charge was already cancelled.')
  if (item.settlementStatus !== 'DEFERRED_TO_NEXT_INSTALLMENT') refuse(409, 'NOT_CANCELLABLE', 'Only an unpaid deferred charge can be cancelled.')
  item.settlementStatus = 'CANCELLED'
  item.reversals.push({ _id: nextId('rv'), kind: 'CANCELLATION', amount: item.totalAmount, note, by: actor(), at: now(), walletTransactionId: null })
  return { record: item }
}

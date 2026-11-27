import { isValidDateRange } from '../utils/dateRange.js'
import { ROLES } from '../utils/roles.js'

const students = ['Demo Student Cedar', 'Demo Student Indigo', 'Demo Student Rowan'].map((fullName, index) => ({
  id: `demo-student-${index + 1}`,
  studentId: `DEMO-S${index + 1}`,
  email: `student${index + 1}@example.invalid`,
  fullName,
}))

const staff = [
  { fullName: 'Demo Coordinator Avery', email: 'avery@example.invalid', role: ROLES.COORDINATOR },
  { fullName: 'Demo Administrator Morgan', email: 'morgan@example.invalid', role: ROLES.ADMINISTRATOR },
]

const activities = [
  [0, 0, 'PROCESSED', 1, '2026-09-15'],
  [1, 1, 'PROCESSED', 1, '2026-09-24'],
  [2, 0, 'PROCESSED', 1, '2026-10-04'],
  [0, 1, 'REOPENED', 1, '2026-10-08'],
  [0, 0, 'PROCESSED', 2, '2026-10-14'],
  [1, 0, 'REOPENED', 1, '2026-10-21'],
  [2, 1, 'REOPENED', 1, '2026-11-03'],
  [1, 1, 'PROCESSED', 2, '2026-11-12'],
  [2, 0, 'PROCESSED', 2, '2026-11-26'],
]

export const demoScheduleActivity = activities.map(([student, actor, action, version, day], index) => ({
  id: `demo-activity-${index + 1}`,
  student: students[student],
  staff: staff[actor],
  action,
  version,
  at: `${day}T10:00:00Z`,
  reason: action === 'REOPENED' ? 'Reopened to review an updated course selection.' : null,
}))

const financialExamples = [
  [0, 'PAID', '2026-09-15', 'WALLET', 2],
  [1, 'DEFERRED_TO_NEXT_INSTALLMENT', '2026-09-22', null, 3],
  [0, 'FAILED', '2026-10-03', 'GATEWAY', 4],
  [2, 'CANCELLED', '2026-10-08', null, 2],
  [1, 'REFUNDED', '2026-10-21', 'GATEWAY', 4],
  [1, 'FAILED', '2026-11-02', 'GATEWAY', 2],
  [2, 'PAID', '2026-11-05', 'GATEWAY', 3],
  [0, 'DEFERRED_TO_NEXT_INSTALLMENT', '2026-11-12', null, 2],
  [0, 'REFUNDED', '2026-11-26', 'WALLET', 4],
]

const financialRecords = financialExamples.map(([student, status, day, method, hours], index) => {
  const number = index + 1
  const id = `demo-record-${number}`
  const deferred = method === null
  const failed = status === 'FAILED'
  const reversed = status === 'REFUNDED' || status === 'CANCELLED'
  const date = `${day}T10:00:00Z`
  const settledAt = failed ? null : reversed ? `${day}T08:00:00Z` : date
  const reference = `DEMO-${deferred ? 'DEF' : 'PAY'}-${number}`
  const totalAmount = hours * 800

  return {
    id,
    requestId: `DEMO-REQ-${number}`,
    student: students[student],
    termName: 'Winter 2026',
    totalHours: hours,
    totalAmount,
    settlementOption: deferred ? 'NEXT_INSTALLMENT' : 'PAY_NOW',
    settlementStatus: status,
    paymentMethod: method,
    installment: deferred ? 'Next' : null,
    transactionReference: !deferred && !failed ? reference : null,
    deferredChargeReference: deferred ? reference : null,
    recordDate: date,
    settledAt,
    courses: [{ courseId: 'demo-course-1', code: 'DEMO101', name: 'Sample elective', hours, pricePerHour: 800, subtotal: totalAmount }],
    receipt: failed ? null : { number: `DEMO-RECEIPT-${number}`, kind: deferred ? 'DEFERRAL' : 'PAYMENT', issuedAt: settledAt },
    attempts: deferred ? [] : [{
      method,
      status: failed ? 'FAILED' : 'SUCCEEDED',
      reference,
      startedAt: settledAt ?? date,
      completedAt: settledAt ?? date,
      failureReason: failed ? 'Card declined in the demo scenario.' : null,
    }],
    reversals: reversed ? [{
      id: `demo-reversal-${number}`,
      kind: status === 'REFUNDED' ? 'REFUND' : 'CANCELLATION',
      amount: totalAmount,
      note: 'Approved after the student withdrew their extra-hours request.',
      by: staff[0],
      at: date,
    }] : [],
  }
}).reverse()

const cairoDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })

export function getDemoFinancialRecords({ search, settlementOption, status, fromDate, toDate } = {}) {
  if (!isValidDateRange({ from: fromDate, to: toDate })) return []
  const needle = search?.trim().toLowerCase()
  return financialRecords.filter((record) => {
    const day = cairoDate.format(Date.parse(record.recordDate))
    return (!settlementOption || record.settlementOption === settlementOption)
      && (!status || record.settlementStatus === status)
      && (!fromDate || day >= fromDate) && (!toDate || day <= toDate)
      && (!needle || [record.student.studentId, record.requestId, record.transactionReference, record.deferredChargeReference,
        ...record.attempts.map((attempt) => attempt.reference)]
        .some((value) => value?.toLowerCase().includes(needle)))
  })
}

export function getDemoFinancialRecord(id) {
  return financialRecords.find((record) => record.id === id)
}

export const demoAdvisors = [
  { id: 'demo-advisor-1', fullName: 'Demo Advisor Ellis', email: 'ellis@example.invalid' },
  { id: 'demo-advisor-2', fullName: 'Demo Advisor Quinn', email: 'quinn@example.invalid' },
]

const demoCourses = [
  { id: 'demo-course-1', code: 'DEMO101', name: 'Sample elective' },
  { id: 'demo-course-2', code: 'DEMO202', name: 'Sample required course' },
]

const requestExamples = [
  [0, 0, 0, '2026-11-26'], [1, 1, 1, '2026-11-12'], [2, 1, 0, '2026-11-03'],
  [1, 0, 1, '2026-10-21'], [0, 0, 0, '2026-10-08'], [2, 1, 1, '2026-09-24'],
  [0, 0, 1, '2026-09-15'], [2, 1, 0, '2026-09-10'],
]

function demoRequestRows(kind, statuses) {
  return requestExamples.map(([student, advisor, course, day], index) => ({
    id: `demo-${kind}-${index + 1}`,
    student: students[student],
    advisor: demoAdvisors[advisor],
    course: demoCourses[course],
    status: statuses[index % statuses.length],
    submittedAt: `${day}T10:00:00Z`,
  }))
}

const demoRequests = {
  slot: demoRequestRows('slot', ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']).map((row, index) => ({
    ...row,
    componentType: ['TUTORIAL', 'LAB', 'LECTURE'][index % 3],
  })),
  removal: demoRequestRows('removal', ['PENDING', 'APPROVED', 'REJECTED']).map((row) => ({
    ...row,
    academicTerm: { name: 'Winter 2026' },
  })),
  extra: demoRequestRows('extra-hours', ['PENDING', 'REJECTED', ...Array(6).fill('APPROVED')]).map((row, index) => {
    const settlementStatus = [null, null, 'AWAITING_PAYMENT_CHOICE', 'PAID', 'DEFERRED_TO_NEXT_INSTALLMENT', 'FAILED', 'CANCELLED', 'REFUNDED'][index]
    const cancellationStatus = [null, null, null, 'PENDING', 'REJECTED', null, 'APPROVED', 'APPROVED'][index]
    const hours = index % 3 + 2
    return {
      ...row,
      courses: [{ courseId: row.course.id, code: row.course.code, hours, pricePerHour: 800, subtotal: hours * 800 }],
      totalCost: hours * 800,
      settlementStatus,
      settlementOption: !settlementStatus || settlementStatus === 'AWAITING_PAYMENT_CHOICE' ? null
        : ['DEFERRED_TO_NEXT_INSTALLMENT', 'CANCELLED'].includes(settlementStatus) ? 'NEXT_INSTALLMENT' : 'PAY_NOW',
      cancellation: cancellationStatus ? { status: cancellationStatus, requestedAt: row.submittedAt } : null,
    }
  }).sort((left, right) => Number(right.cancellation?.status === 'PENDING') - Number(left.cancellation?.status === 'PENDING')),
}

export const demoGraduationPlans = demoRequestRows('plan', ['SUBMITTED', 'ACCEPTED', 'DRAFT']).map((row, index) => ({
  ...row,
  submittedAt: row.status === 'DRAFT' ? null : row.submittedAt,
  exitExam: index % 2 === 0 && row.status !== 'DRAFT' ? { status: 'APPROVED' } : null,
}))

export function getDemoRequests(kind, filters, page, limit) {
  const { search, status, courseId, advisorId, fromDate, toDate, settlementOption, settlementStatus, cancellationStatus } = filters
  const needle = search?.trim().toLowerCase()
  const requests = isValidDateRange({ from: fromDate, to: toDate }) ? demoRequests[kind].filter((row) => {
    const day = cairoDate.format(Date.parse(row.submittedAt))
    const searchValues = [row.student.studentId, row.id]
    if (kind !== 'extra') searchValues.push(row.student.fullName, row.course.code, row.advisor.fullName)
    return (!status || row.status === status) && (!courseId || row.course.id === courseId)
      && (!advisorId || row.advisor.id === advisorId)
      && (!fromDate || day >= fromDate) && (!toDate || day <= toDate)
      && (!settlementOption || row.settlementOption === settlementOption)
      && (!settlementStatus || row.settlementStatus === settlementStatus)
      && (!cancellationStatus || row.cancellation?.status === cancellationStatus)
      && (!needle || searchValues.some((value) => value.toLowerCase().includes(needle)))
  }) : []
  const currentPage = Math.min(Math.floor(page), Math.max(1, Math.ceil(requests.length / limit)))
  return { requests: requests.slice((currentPage - 1) * limit, currentPage * limit), total: requests.length, page: currentPage, limit, courses: demoCourses }
}

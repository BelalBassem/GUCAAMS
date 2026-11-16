import StatusBadge from './StatusBadge.jsx'
import { formatDateTime, formatMoney } from '../utils/formatters.js'
import { EXTRA_HOURS_DECISION, SETTLEMENT_STATUS } from '../utils/statuses.js'

// What an approved request's settlement (95) means for usable hours. The server sends
// settlementStatus on every request; a deferral activates the hours without a payment.
const SETTLEMENT_NOTES = {
  [SETTLEMENT_STATUS.PAID]: 'Paid · funding applies only to the named courses.',
  [SETTLEMENT_STATUS.DEFERRED_TO_NEXT_INSTALLMENT]: 'Added to the next installment · the hours are active for the named courses.',
  [SETTLEMENT_STATUS.FAILED]: 'Payment failed · zero usable extra hours until the student pays or defers.',
  [SETTLEMENT_STATUS.CANCELLED]: 'Charge cancelled · zero usable extra hours.',
  [SETTLEMENT_STATUS.REFUNDED]: 'Refunded to the wallet · zero usable extra hours.',
}

function usableHoursNote(request) {
  if (request.status === EXTRA_HOURS_DECISION.PENDING) return 'Awaiting Coordinator decision · zero usable extra hours.'
  if (request.status === EXTRA_HOURS_DECISION.WITHDRAWN) return 'Withdrawn by the Advisor before a decision · zero usable extra hours.'
  if (request.status === EXTRA_HOURS_DECISION.REJECTED) return 'Rejected · zero usable extra hours.'
  if (SETTLEMENT_NOTES[request.settlementStatus]) return SETTLEMENT_NOTES[request.settlementStatus]
  return request.isPaid ? SETTLEMENT_NOTES[SETTLEMENT_STATUS.PAID] : 'Approved · awaiting the student’s payment choice · zero usable extra hours.'
}

export default function ExtraHoursRequestSummary({ request }) {
  const settlement = request.status === EXTRA_HOURS_DECISION.APPROVED ? request.settlementStatus : null
  return <div className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center gap-3"><StatusBadge status={request.status} />{settlement ? <StatusBadge status={settlement} /> : null}<span className="text-small text-ink-muted">{formatDateTime(request.submittedAt)} · {request.academicTerm?.name}</span></div>
    <ul className="divide-y divide-line text-small">{request.courses.map((course) => <li key={course.courseId} className="flex flex-wrap justify-between gap-2 py-2">
      <span><span className="font-mono">{course.code}</span> · {course.name}<span className="block text-ink-muted">{course.creditHours} course hours · {course.repeated ? 'Repeated' : 'New'} · {formatMoney(course.pricePerHour)} / extra hour</span></span>
      <span className="font-mono">{course.hours} extra hours · {formatMoney(course.subtotal)}</span>
    </li>)}</ul>
    <p className="font-medium">{request.totalHours} extra hours · {formatMoney(request.totalCost)}</p>
    <p className="text-small text-ink-muted">{usableHoursNote(request)}</p>
    {request.status === EXTRA_HOURS_DECISION.APPROVED ? <dl className="grid gap-2 text-small sm:grid-cols-2">
      <div><dt className="text-ink-muted">Settlement option</dt><dd>{request.settlementOption === 'NEXT_INSTALLMENT' ? 'Next installment' : request.settlementOption === 'PAY_NOW' ? 'Pay now' : 'Not chosen'}</dd></div>
      <div><dt className="text-ink-muted">Payment method</dt><dd>{request.paymentMethod ?? 'Not applicable'}</dd></div>
      <div><dt className="text-ink-muted">Reference</dt><dd className="font-mono">{request.deferredChargeReference ?? request.transactionReference ?? 'Not available yet'}</dd></div>
      {request.installment ? <div><dt className="text-ink-muted">Installment</dt><dd>{request.installment}</dd></div> : null}
      {request.receiptId ? <div><dt className="text-ink-muted">Receipt / confirmation</dt><dd className="font-mono">{request.receiptId}</dd></div> : null}
      {request.settledAt ? <div><dt className="text-ink-muted">Confirmed</dt><dd>{formatDateTime(request.settledAt)}</dd></div> : null}
    </dl> : null}
    {request.note ? <p className="whitespace-pre-wrap text-small">Advisor note: {request.note}</p> : null}
    {request.decision ? <div className="border-l-2 border-line pl-3"><p className="whitespace-pre-wrap text-small">{request.decision.note}</p><p className="mt-1 text-caption text-ink-muted">{request.decision.decidedBy?.fullName ?? 'Coordinator'} · {formatDateTime(request.decision.decidedAt)}</p></div> : null}
  </div>
}

import StatusBadge from './StatusBadge.jsx'
import { formatDateTime, formatMoney, plural } from '../utils/formatters.js'
import { EXTRA_HOURS_DECISION, SETTLEMENT_STATUS } from '../utils/statuses.js'

// What an approved request's settlement (95) means for usable hours. The server sends
// settlementStatus on every request; a deferral activates the hours without a payment.
const SETTLEMENT_NOTES = {
  [SETTLEMENT_STATUS.PAID]: 'Paid. The hours apply only to the named courses.',
  [SETTLEMENT_STATUS.DEFERRED_TO_NEXT_INSTALLMENT]: 'Added to the next installment. The hours are active for the named courses.',
  [SETTLEMENT_STATUS.FAILED]: 'Payment failed. The hours can’t be used until the student pays or defers.',
  [SETTLEMENT_STATUS.CANCELLED]: 'Charge cancelled. The hours can’t be used.',
  [SETTLEMENT_STATUS.REFUNDED]: 'Refunded to the wallet. The hours can’t be used.',
}

function usableHoursNote(request) {
  if (request.cancellation?.status === 'APPROVED') {
    if (request.settlementStatus === SETTLEMENT_STATUS.REFUNDED) return 'The payment was refunded to the student’s wallet.'
    if (request.settlementStatus === SETTLEMENT_STATUS.CANCELLED && request.settlementOption === 'NEXT_INSTALLMENT') {
      return 'The deferred charge was removed from the next installment.'
    }
    if ([SETTLEMENT_STATUS.PAID, SETTLEMENT_STATUS.DEFERRED_TO_NEXT_INSTALLMENT].includes(request.settlementStatus)) {
      return 'The extra hours were revoked. The charge still needs a financial reversal.'
    }
    return 'The extra hours were cancelled.'
  }
  if (request.cancellation?.status === 'PENDING') return 'The Coordinator is reviewing the cancellation request.'
  if (request.status === EXTRA_HOURS_DECISION.PENDING) return 'The hours can’t be used until the Coordinator approves and the student pays or defers.'
  if (request.status === EXTRA_HOURS_DECISION.WITHDRAWN) return 'Withdrawn by the Advisor before a decision. The hours can’t be used.'
  if (request.status === EXTRA_HOURS_DECISION.REJECTED) return 'Rejected. The hours can’t be used.'
  if (SETTLEMENT_NOTES[request.settlementStatus]) return SETTLEMENT_NOTES[request.settlementStatus]
  return request.isPaid ? SETTLEMENT_NOTES[SETTLEMENT_STATUS.PAID] : 'Approved. The hours can’t be used until the student pays or defers.'
}

function CancellationHistory({ request }) {
  const recorded = request.cancellationHistory ?? []
  const entries = request.cancellation?.status === 'PENDING' || (request.cancellation && !recorded.length)
    ? [...recorded, request.cancellation] : recorded
  if (!entries.length) return null
  return (
    <section className="space-y-2 text-small" aria-label="Cancellation history">
      <h3 className="font-medium">Cancellation history</h3>
      <ul className="divide-y divide-line">
        {entries.map((entry, index) => (
          <li className="space-y-1 py-2" key={`${entry.requestedAt}:${index}`}>
            <p><StatusBadge status={entry.status} /> <span className="text-ink-muted">Requested {formatDateTime(entry.requestedAt)}</span></p>
            <p className="whitespace-pre-wrap">Reason: {entry.reason}</p>
            {entry.decidedAt ? (
              <p className="whitespace-pre-wrap">{entry.decidedBy?.fullName ?? 'Coordinator'} · {formatDateTime(entry.decidedAt)}: {entry.responseNote}</p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}

// showStatus: false where the page header already shows the request's status badge.
export default function ExtraHoursRequestSummary({ request, showStatus = true }) {
  const settlement = request.status === EXTRA_HOURS_DECISION.APPROVED ? request.settlementStatus : null
  return <div className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center gap-3">
      {showStatus ? <StatusBadge status={request.status} /> : null}
      {settlement ? <StatusBadge status={settlement} /> : null}
      <span className="text-small text-ink-muted">Submitted {formatDateTime(request.submittedAt)}{showStatus && request.academicTerm?.name ? ` · ${request.academicTerm.name}` : ''}</span>
    </div>
    <ul className="divide-y divide-line text-small">{request.courses.map((course) => <li key={course.courseId} className="flex flex-wrap justify-between gap-2 py-2">
      <span><span className="font-mono">{course.code}</span> · {course.name}<span className="block text-ink-muted">{course.creditHours} course hours · {course.repeated ? 'Repeated' : 'New'} · {formatMoney(course.pricePerHour)} / extra hour</span></span>
      <span className="font-mono">{plural(course.hours, 'extra hour')} · {formatMoney(course.subtotal)}</span>
    </li>)}</ul>
    {/* One course: its row already is the total. */}
    {request.courses.length > 1 ? <p className="font-medium">Total · {plural(request.totalHours, 'extra hour')} · {formatMoney(request.totalCost)}</p> : null}
    <p className="text-small text-ink-muted">{usableHoursNote(request)}</p>
    {request.settlementBlock?.code === 'PAYMENT_REVIEW_REQUIRED' ? <p className="text-small">{request.settlementBlock.message}</p> : null}
    {request.status === EXTRA_HOURS_DECISION.APPROVED ? <dl className="grid gap-2 text-small sm:grid-cols-2">
      <div><dt className="text-ink-muted">Settlement option</dt><dd>{request.settlementOption === 'NEXT_INSTALLMENT' ? 'Next installment' : request.settlementOption === 'PAY_NOW' ? 'Pay now' : 'Not chosen'}</dd></div>
      <div><dt className="text-ink-muted">Payment method</dt><dd>{request.paymentMethod ?? 'Not applicable'}</dd></div>
      <div><dt className="text-ink-muted">Reference</dt><dd className="font-mono">{request.deferredChargeReference ?? request.transactionReference ?? 'Not available yet'}</dd></div>
      {request.installment ? <div><dt className="text-ink-muted">Installment</dt><dd>{request.installment}</dd></div> : null}
      {request.receiptId ? <div><dt className="text-ink-muted">Receipt / confirmation</dt><dd className="font-mono">{request.receiptId}</dd></div> : null}
      {request.settledAt ? <div><dt className="text-ink-muted">Confirmed</dt><dd>{formatDateTime(request.settledAt)}</dd></div> : null}
    </dl> : null}
    {request.note ? <p className="whitespace-pre-wrap text-small">Advisor note: {request.note}</p> : null}
    {request.decision ? <div className="rounded-md bg-surface-sunken px-3.5 py-3"><p className="whitespace-pre-wrap text-small">{request.decision.note}</p><p className="mt-1 text-caption text-ink-muted">{request.decision.decidedBy?.fullName ?? 'Coordinator'} · {formatDateTime(request.decision.decidedAt)}</p></div> : null}
    <CancellationHistory request={request} />
  </div>
}

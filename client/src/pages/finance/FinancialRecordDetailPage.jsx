import { useQuery } from '@tanstack/react-query'
import { useParams, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { getFinancialRecord } from '../../services/financialService.js'
import { formatDateTime, formatMoney, plural } from '../../utils/formatters.js'
import { ROLE_LABELS } from '../../utils/roles.js'
import { PAYMENT_METHODS, SETTLEMENT_OPTIONS, SETTLEMENT_STATUS } from '../../utils/statuses.js'

// One financial record (Loay; reqs 101, 102). Coordinator and Administrator.
// The charge, its courses, every payment attempt and the reversal history. The Back
// link returns to the list with the search and filters it was opened from.
// Refund and cancel (102) have no server action yet, so both buttons stay disabled
// with the reason and refundRecord / cancelDeferredCharge are never called.
// Contract: services/financialService.js getFinancialRecord (agreed with Mariam).

const LIST = '/financial-records'
const NEXT_INSTALLMENT = 'NEXT_INSTALLMENT'
const NOT_FOUND = ['RECORD_NOT_FOUND', 'INVALID_ID']
const NOT_DELIVERED = "This action isn't available yet: the server can't process refunds or cancellations so far."
const REVERSAL_KINDS = { REFUND: 'Refund to wallet', CANCELLATION: 'Deferred charge cancelled' }
const RECEIPT_KINDS = { PAYMENT: 'Payment receipt', DEFERRAL: 'Deferred-payment confirmation' }

const labelOf = (options, value) => options.find((option) => option.value === value)?.label ?? null
const words = (value) => (value ? String(value).charAt(0) + String(value).slice(1).toLowerCase().replace(/_/g, ' ') : '')
const none = <span className="text-ink-muted">None</span>

// Why each 102 action is off: the record's state first, so "cannot refund twice" shows.
function refundReason(record) {
  if (record.settlementStatus === SETTLEMENT_STATUS.REFUNDED) return 'This payment was already refunded; it cannot be refunded twice.'
  if (record.settlementStatus !== SETTLEMENT_STATUS.PAID) return 'Only a paid charge can be refunded to the wallet.'
  return NOT_DELIVERED
}

function cancelReason(record) {
  if (record.settlementOption === NEXT_INSTALLMENT && record.settlementStatus === SETTLEMENT_STATUS.CANCELLED) return 'This deferred charge was already cancelled.'
  if (record.settlementStatus !== SETTLEMENT_STATUS.DEFERRED_TO_NEXT_INSTALLMENT) return 'Only an unpaid deferred charge can be cancelled.'
  return NOT_DELIVERED
}

const COURSE_COLUMNS = [
  {
    key: 'course',
    header: 'Course',
    render: (course) => (
      <span className="flex flex-col py-2">
        <span className="font-mono text-small font-medium text-ink-strong">{course.code}</span>
        <span className="text-ink">{course.name}</span>
      </span>
    ),
  },
  { key: 'repeated', header: 'Type', width: '130px', render: (course) => (course.repeated ? 'Repeated course' : 'New course') },
  { key: 'hours', header: 'Extra hours', align: 'right', mono: true, width: '110px', render: (course) => course.hours },
  { key: 'pricePerHour', header: 'Price per hour', align: 'right', mono: true, width: '150px', render: (course) => formatMoney(course.pricePerHour) },
  { key: 'subtotal', header: 'Subtotal', align: 'right', mono: true, width: '150px', render: (course) => formatMoney(course.subtotal) },
]

const ATTEMPT_COLUMNS = [
  { key: 'startedAt', header: 'Started', width: '180px', render: (attempt) => formatDateTime(attempt.startedAt, 'Not recorded') },
  { key: 'method', header: 'Method', width: '170px', render: (attempt) => labelOf(PAYMENT_METHODS, attempt.method) ?? words(attempt.method) },
  { key: 'status', header: 'Result', width: '120px', render: (attempt) => words(attempt.status) || 'Unknown' },
  { key: 'reference', header: 'Reference', mono: true, render: (attempt) => attempt.reference ?? none },
  { key: 'gatewayTransactionId', header: 'Gateway transaction', mono: true, render: (attempt) => attempt.gatewayTransactionId ?? attempt.walletTransactionId ?? none },
  { key: 'failureReason', header: 'Failure reason', render: (attempt) => attempt.failureReason ?? none },
  { key: 'completedAt', header: 'Completed', width: '180px', render: (attempt) => formatDateTime(attempt.completedAt, 'Not completed') },
]

const REVERSAL_COLUMNS = [
  { key: 'at', header: 'Date', width: '180px', render: (reversal) => formatDateTime(reversal.at, 'Not recorded') },
  { key: 'kind', header: 'Reversal', width: '200px', render: (reversal) => REVERSAL_KINDS[reversal.kind] ?? words(reversal.kind) },
  { key: 'amount', header: 'Amount', align: 'right', mono: true, width: '140px', render: (reversal) => formatMoney(reversal.amount) },
  {
    key: 'by',
    header: 'By',
    render: (reversal) => (
      <span className="flex flex-col py-2">
        <span className="text-ink-strong">{reversal.by?.fullName ?? 'Not recorded'}</span>
        <span className="text-caption text-ink-muted">
          {[reversal.by?.role ? (ROLE_LABELS[String(reversal.by.role).toUpperCase()] ?? words(reversal.by.role)) : null, reversal.by?.email].filter(Boolean).join(' · ')}
        </span>
      </span>
    ),
  },
  { key: 'note', header: 'Note', render: (reversal) => reversal.note || none },
]

function LoadingView() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading the record">
      <Card>
        <Card.Body className="grid gap-5 sm:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((key) => (
            <span key={key} className="flex flex-col gap-2">
              <Skeleton className="h-2.5 w-20" />
              <Skeleton className="h-4 w-36" />
            </span>
          ))}
        </Card.Body>
      </Card>
      <DataTable loading columns={COURSE_COLUMNS} rows={[]} skeletonRows={3} />
    </div>
  )
}

function RecordBody({ record }) {
  const deferred = record.settlementOption === NEXT_INSTALLMENT
  return (
    <div className="flex flex-col gap-5">
      <Alert tone="locked" title="Refund and cancel are not available yet.">
        A paid charge will be refunded to the student&apos;s wallet once, and an unpaid deferred charge cancelled without a wallet credit, when the server supports it. Every
        reversal stays in the history below.
      </Alert>

      <Card>
        <Card.Header title="Charge" description={`Request ${record.requestId ?? record.id}`} actions={<StatusBadge status={record.settlementStatus} />} />
        <Card.Body>
          <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Student">{record.student?.fullName ?? 'Unavailable student'}</Detail>
            <Detail label="Student ID" mono>
              {record.student?.studentId ?? 'Not recorded'}
            </Detail>
            <Detail label="Email">{record.student?.email ?? 'Not recorded'}</Detail>
            <Detail label="Term">{record.termName || 'Not recorded'}</Detail>
            <Detail label="Extra hours">{plural(record.totalHours ?? 0, 'extra hour')}</Detail>
            <Detail label="Amount" mono>
              {formatMoney(record.totalAmount)}
            </Detail>
            <Detail label="Settlement option">{labelOf(SETTLEMENT_OPTIONS, record.settlementOption) ?? 'None confirmed'}</Detail>
            {deferred ? (
              <Detail label="Installment">{record.installment ?? 'Not recorded'}</Detail>
            ) : (
              <Detail label="Payment method">{labelOf(PAYMENT_METHODS, record.paymentMethod) ?? 'None'}</Detail>
            )}
            <Detail label={deferred ? 'Deferred-charge reference' : 'Transaction reference'} mono>
              {(deferred ? record.deferredChargeReference : record.transactionReference) ?? 'None'}
            </Detail>
            <Detail label="Record date">{formatDateTime(record.recordDate, 'Not recorded')}</Detail>
            <Detail label="Settled on">{formatDateTime(record.settledAt, 'Not settled')}</Detail>
            <Detail label="Receipt">
              {record.receipt ? (
                <span className="flex flex-col">
                  <span className="font-mono">{record.receipt.number}</span>
                  <span className="text-caption text-ink-muted">
                    {RECEIPT_KINDS[record.receipt.kind] ?? words(record.receipt.kind)} · {formatDateTime(record.receipt.issuedAt, '')}
                  </span>
                </span>
              ) : (
                'None issued'
              )}
            </Detail>
          </dl>
          {record.approval?.note ? (
            <p className="mt-5 rounded-md bg-surface-sunken px-3.5 py-3 text-small text-ink">
              Coordinator approval note: {record.approval.note}
              {record.approval.decidedAt ? <span className="block text-caption text-ink-muted">{formatDateTime(record.approval.decidedAt)}</span> : null}
            </p>
          ) : null}
        </Card.Body>
      </Card>

      <DataTable
        caption="Courses on this extra-hours request"
        toolbar={<span className="text-section font-semibold text-ink-strong">Courses</span>}
        columns={COURSE_COLUMNS}
        rows={record.courses ?? []}
        rowKey={(course) => course.courseId ?? course.code}
        empty={{ icon: 'book', title: 'No courses recorded', description: 'This charge lists no courses.' }}
        footer={
          <>
            <span>Total · {plural(record.totalHours ?? 0, 'extra hour')}</span>
            <span className="font-mono">{formatMoney(record.totalAmount)}</span>
          </>
        }
      />

      <DataTable
        caption="Payment attempts, in order"
        toolbar={<span className="text-section font-semibold text-ink-strong">Payment attempts</span>}
        columns={ATTEMPT_COLUMNS}
        rows={record.attempts ?? []}
        rowKey={(attempt) => `${attempt.startedAt ?? ''}-${attempt.reference ?? attempt.gatewayTransactionId ?? attempt.method}`}
        empty={{ icon: 'card', title: 'No payment attempts', description: deferred ? 'A deferred charge is never paid through the wallet or the gateway.' : 'No wallet or card payment was attempted.' }}
      />

      <DataTable
        caption="Reversal history"
        toolbar={<span className="text-section font-semibold text-ink-strong">Reversal history</span>}
        columns={REVERSAL_COLUMNS}
        rows={record.reversals ?? []}
        rowKey={(reversal) => reversal.id}
        empty={{ icon: 'history', title: 'No refunds or cancellations', description: 'Refunds and cancellations of this charge will be listed here.' }}
      />
    </div>
  )
}

export default function FinancialRecordDetailPage() {
  const { recordId } = useParams()
  const [params] = useSearchParams()
  const from = params.get('from')
  const back = { label: 'Financial records', to: from && from.startsWith(LIST) ? from : LIST }
  const query = useQuery({ queryKey: ['financial-records', 'detail', recordId], queryFn: () => getFinancialRecord(recordId), retry: false })
  const record = query.data

  let body
  if (query.isPending) {
    body = <LoadingView />
  } else if (query.isError && NOT_FOUND.includes(query.error.code)) {
    body = (
      <Card>
        <EmptyState
          tone="danger"
          icon="receipt"
          title="Record not found"
          description={`${query.error.message}. It may have been opened from an old link.`}
          action={
            <Button icon="arrow-left" to={back.to}>
              Back to financial records
            </Button>
          }
        />
      </Card>
    )
  } else if (query.isError) {
    body = (
      <Card>
        <ErrorState title="Couldn't load this record" error={query.error} onRetry={() => query.refetch()} />
      </Card>
    )
  } else {
    body = <RecordBody record={record} />
  }

  return (
    <>
      <PageHeader
        back={back}
        title="Financial record"
        badge={record ? <StatusBadge status={record.settlementStatus} /> : null}
        meta={record ? [record.student?.fullName, record.student?.studentId, formatMoney(record.totalAmount)] : []}
        actions={
          record ? (
            <>
              <Button variant="danger-quiet" icon="x-circle" disabledReason={cancelReason(record)}>
                Cancel deferred charge
              </Button>
              <Button variant="danger-quiet" icon="wallet" disabledReason={refundReason(record)}>
                Refund to wallet
              </Button>
            </>
          ) : null
        }
      />
      {body}
    </>
  )
}

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import CopyText from '../../components/CopyText.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getDemoFinancialRecord } from '../../mocks/reportData.js'
import { cancelDeferredCharge, getFinancialRecord, refundRecord } from '../../services/financialService.js'
import { formatDateTime, formatMoney, plural } from '../../utils/formatters.js'
import { ROLE_LABELS } from '../../utils/roles.js'
import { PAYMENT_METHODS, SETTLEMENT_OPTIONS, SETTLEMENT_STATUS } from '../../utils/statuses.js'

// One financial record (Loay; reqs 101, 102). Coordinator and Administrator.
// The charge, its courses, every payment attempt and the reversal history. The Back
// link returns to the list with the search and filters it was opened from.
// Refund and cancel (102): once the Coordinator approved the student's cancellation of
// the request, a paid charge can be refunded to the wallet (once) and an unpaid deferred
// charge cancelled (no money moves). Both need a note and keep a reversal in the history.
// Contract: services/financialService.js (agreed with Mariam).

const LIST = '/financial-records'
const NEXT_INSTALLMENT = 'NEXT_INSTALLMENT'
const NOT_FOUND = ['RECORD_NOT_FOUND', 'INVALID_ID']
const NOTE_MAX = 1000
const CANCELLATION_STATUS = { PENDING: 'PENDING', APPROVED: 'APPROVED', REJECTED: 'REJECTED' }
const REVERSAL_KINDS = { REFUND: 'Refund to wallet', CANCELLATION: 'Deferred charge cancelled' }
const RECEIPT_KINDS = { PAYMENT: 'Payment receipt', DEFERRAL: 'Deferred-payment confirmation' }

const labelOf = (options, value) => options.find((option) => option.value === value)?.label ?? null
const words = (value) => (value ? String(value).charAt(0) + String(value).slice(1).toLowerCase().replace(/_/g, ' ') : '')
const none = <span className="text-ink-muted">None</span>

// Why the cancellation does not allow a refund or cancel yet, or null when it does.
function cancellationBlock(record) {
  const status = record.cancellation?.status
  if (status === CANCELLATION_STATUS.APPROVED) return null
  if (status === CANCELLATION_STATUS.PENDING) return "The student's cancellation request is waiting for the Coordinator's decision."
  if (status === CANCELLATION_STATUS.REJECTED) return "The Coordinator rejected the student's cancellation request."
  return 'The student has not asked to cancel this request.'
}

// Why each 102 action is off: the record's state first, so "cannot refund twice" shows.
function refundReason(record) {
  if (record.settlementStatus === SETTLEMENT_STATUS.REFUNDED) return 'This payment was already refunded; it cannot be refunded twice.'
  if (record.settlementStatus !== SETTLEMENT_STATUS.PAID) return 'Only a paid charge can be refunded to the wallet.'
  return cancellationBlock(record)
}

function cancelReason(record) {
  if (record.settlementOption === NEXT_INSTALLMENT && record.settlementStatus === SETTLEMENT_STATUS.CANCELLED) return 'This deferred charge was already cancelled.'
  if (record.settlementStatus !== SETTLEMENT_STATUS.DEFERRED_TO_NEXT_INSTALLMENT) return 'Only an unpaid deferred charge can be cancelled.'
  return cancellationBlock(record)
}

const CANCELLATION_TEXT = {
  [CANCELLATION_STATUS.PENDING]: { tone: 'warning', title: 'Cancellation requested.', text: 'The student asked to cancel this request; the Coordinator has not decided yet.' },
  [CANCELLATION_STATUS.APPROVED]: { tone: 'info', title: 'Cancellation approved.', text: 'The Coordinator approved the student\'s cancellation. Refund a paid charge to the wallet, or cancel an unpaid deferred charge; either is recorded below.' },
  [CANCELLATION_STATUS.REJECTED]: { tone: 'info', title: 'Cancellation rejected.', text: 'The Coordinator rejected the student\'s cancellation, so the charge stands.' },
}

const ACTIONS = {
  refund: {
    run: refundRecord,
    title: (record) => `Refund ${formatMoney(record.totalAmount)} to ${record.student?.fullName ?? 'the student'}'s wallet?`,
    description: 'The amount is credited to the student\'s wallet once, the extra hours are revoked, and the refund is kept in the reversal history. It cannot be refunded again.',
    confirm: 'Refund to wallet',
    icon: 'wallet',
    done: 'Refunded to the wallet',
  },
  cancel: {
    run: cancelDeferredCharge,
    title: (record) => `Cancel the deferred ${formatMoney(record.totalAmount)} charge?`,
    description: 'The amount is removed from the student\'s next installment without a wallet credit, the extra hours are revoked, and the cancellation is kept in the reversal history.',
    confirm: 'Cancel deferred charge',
    icon: 'x-circle',
    done: 'Deferred charge cancelled',
  },
}

// Asks for the note the server requires, then refunds or cancels (102).
function ReversalDialog({ kind, record, onClose }) {
  const action = ACTIONS[kind]
  const toast = useToast()
  const client = useQueryClient()
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState(false)
  const trimmed = note.trim()
  const noteError = touched && !trimmed ? 'Write a note explaining the reversal.' : null
  const mutation = useMutation({
    mutationFn: () => action.run(record.id, { note: trimmed }),
    onSuccess: (updated) => {
      client.setQueryData(['financial-records', 'detail', record.id], updated)
      void client.invalidateQueries({ queryKey: ['financial-records'] })
      toast.success(action.done)
      onClose()
    },
    // A refusal that means the record moved on (already refunded, cancellation changed): show the latest.
    onError: () => void client.invalidateQueries({ queryKey: ['financial-records', 'detail', record.id] }),
  })
  return (
    <ConfirmDialog
      open
      title={action.title(record)}
      description={action.description}
      confirmLabel={action.confirm}
      icon={action.icon}
      loading={mutation.isPending}
      error={mutation.error?.message}
      onCancel={onClose}
      onConfirm={() => {
        setTouched(true)
        if (trimmed) mutation.mutate()
      }}
    >
      <Field label="Note" required error={noteError} help="Kept in the reversal history.">
        {(props) => <Textarea {...props} rows={3} maxLength={NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} onBlur={() => setTouched(true)} />}
      </Field>
    </ConfirmDialog>
  )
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
      {record.cancellation && CANCELLATION_TEXT[record.cancellation.status] ? (
        <Alert tone={CANCELLATION_TEXT[record.cancellation.status].tone} title={CANCELLATION_TEXT[record.cancellation.status].title}>
          {CANCELLATION_TEXT[record.cancellation.status].text}
          {record.cancellation.reason ? <span className="mt-1 block">Student&apos;s reason: {record.cancellation.reason}</span> : null}
          {record.cancellation.responseNote ? <span className="mt-1 block">Coordinator&apos;s note: {record.cancellation.responseNote}</span> : null}
        </Alert>
      ) : null}

      <Card>
        <Card.Header title="Charge" description={`Request ${record.requestId ?? record.id}`} actions={<StatusBadge status={record.settlementStatus} />} />
        <Card.Body>
          <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {record.chargeId ? (
              <Detail label="Record ID" mono><CopyText value={record.chargeId} label="record ID" /></Detail>
            ) : null}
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
  if (params.get('data') === 'demo' || recordId?.startsWith('demo-')) {
    const listParams = new URLSearchParams(from?.startsWith(`${LIST}?`) ? from.slice(LIST.length + 1) : '')
    listParams.set('data', 'demo')
    const back = { label: 'Financial records', to: `${LIST}?${listParams}` }
    const record = getDemoFinancialRecord(recordId)

    return (
      <>
        <PageHeader
          back={back}
          title="Financial record"
          badge={record ? <StatusBadge status={record.settlementStatus} /> : null}
          meta={['Demo data · Read-only', record?.student.fullName, record?.student.studentId]}
        />
        {record ? <RecordBody record={record} /> : <EmptyState icon="receipt" title="Demo record not found" />}
      </>
    )
  }

  const back = { label: 'Financial records', to: from && from.startsWith(LIST) ? from : LIST }
  return <LiveFinancialRecord key={recordId} recordId={recordId} back={back} />
}

function LiveFinancialRecord({ recordId, back }) {
  const query = useQuery({ queryKey: ['financial-records', 'detail', recordId], queryFn: () => getFinancialRecord(recordId), retry: false })
  const record = query.data
  const [action, setAction] = useState(null)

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
              <Button variant="danger-quiet" icon="x-circle" disabledReason={cancelReason(record)} onClick={() => setAction('cancel')}>
                Cancel deferred charge
              </Button>
              <Button variant="danger-quiet" icon="wallet" disabledReason={refundReason(record)} onClick={() => setAction('refund')}>
                Refund to wallet
              </Button>
            </>
          ) : null
        }
      />
      {body}
      {action && record ? <ReversalDialog kind={action} record={record} onClose={() => setAction(null)} /> : null}
    </>
  )
}

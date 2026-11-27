import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import ToggleChip from '../../components/ui/ToggleChip.jsx'
import { useToast } from '../../hooks/useToast.js'
import { MY_EXTRA_HOURS_REQUESTS_KEY } from '../../services/extraHoursService.js'
import MyExtraHoursRequests from './MyExtraHoursRequests.jsx'
import {
  PAYMENT_ERRORS,
  confirmGatewayPayment,
  deferCharge,
  getMyCharges,
  getMyPaymentHistory,
  payWithWallet,
  startGatewayPayment,
} from '../../services/paymentService.js'
import { formatDate, formatDateTime, formatMoney, formatTime, plural } from '../../utils/formatters.js'
import { PAYMENT_METHODS, SETTLEMENT_OPTIONS, SETTLEMENT_STATUS } from '../../utils/statuses.js'

// Extra-hours payment (Loay; reqs 88, 90, 91, 92, 93, 97). Advising Student only.
// Every approved extra-hours request with its itemized price, the wallet balance,
// the Pay now (wallet or sandbox card gateway) / Add to next installment choice, the
// return from the card gateway, and the payment and deferral history.
// Contract: services/paymentService.js (agreed with Mariam). The charge id is the
// extra-hours request id. Card details are typed on the gateway's page only; this page
// never sees or stores them.

const CHARGES_KEY = ['payments', 'me']
const HISTORY_KEY = ['payments', 'me', 'history']
const BREADCRUMBS = [{ label: 'My schedule', to: '/schedule' }, { label: 'Extra-hours payment' }]
const WALLET = 'WALLET'
const GATEWAY = 'GATEWAY'
const NEXT_INSTALLMENT = 'NEXT_INSTALLMENT'
const DEFERRAL = 'DEFERRAL'
const PAID = 'PAID'
const PENDING = 'PENDING'

// The gateway sends the browser back to /extra-hours?gatewayReturn=<requestId>, adding
// its own transaction id as `id`.
const RETURN_PARAM = 'gatewayReturn'
const TRANSACTION_ID = /^\d{1,20}$/

// Refusals after which the page's view of the charges or the wallet is stale.
const BLOCKED_PAYMENT = [PAYMENT_ERRORS.CANCELLATION_PENDING, PAYMENT_ERRORS.REQUEST_CANCELLED, PAYMENT_ERRORS.PAYMENT_REVIEW_REQUIRED]
const REFETCH_ON = [
  ...BLOCKED_PAYMENT,
  PAYMENT_ERRORS.INSUFFICIENT_BALANCE,
  PAYMENT_ERRORS.CHOICE_ALREADY_MADE,
  PAYMENT_ERRORS.CHARGE_CANCELLED,
  PAYMENT_ERRORS.PAYMENT_IN_PROGRESS,
  PAYMENT_ERRORS.NEXT_INSTALLMENT_UNAVAILABLE,
]

// The gateway answered that the payment did not go through: every option opens again (93).
const RETRYABLE = [PAYMENT_ERRORS.PAYMENT_FAILED, PAYMENT_ERRORS.PAYMENT_CANCELLED]
// Checking again cannot change these answers.
const FINAL_RETURN_ERRORS = [...RETRYABLE, ...BLOCKED_PAYMENT, PAYMENT_ERRORS.DUPLICATE_PAYMENT, PAYMENT_ERRORS.NO_GATEWAY_PAYMENT]

const labelOf = (options, value) => options.find((option) => option.value === value)?.label ?? null

// The same rule the server applies: an option can still be chosen while nothing is
// confirmed, or after a gateway payment failed or was cancelled. A deferred charge
// cancelled by the university is final.
function isOpen(charge) {
  if (charge.settlementBlock) return false
  const status = charge.settlementStatus
  if (status === SETTLEMENT_STATUS.AWAITING_PAYMENT_CHOICE || status === SETTLEMENT_STATUS.FAILED) return true
  return status === SETTLEMENT_STATUS.CANCELLED && charge.settlementOption !== NEXT_INSTALLMENT
}

// The server's reason, plus when an open checkout lets go of the charge.
function refreshStudentPayments(client) {
  void client.invalidateQueries({ queryKey: CHARGES_KEY })
  void client.invalidateQueries({ queryKey: MY_EXTRA_HOURS_REQUESTS_KEY })
  // A wallet payment debits the Wallet page's balance and history (req 89).
  void client.invalidateQueries({ queryKey: ['wallet'] })
}

function refusalMessage(error) {
  if (error.code === PAYMENT_ERRORS.PAYMENT_IN_PROGRESS && error.details?.expiresAt) {
    return `${error.message} You can choose again after ${formatTime(error.details.expiresAt)}, or finish that card payment first.`
  }
  return error.message
}

function chargeTitle(charge) {
  return `${charge.termName || 'Extra hours'} · ${plural(charge.totalHours ?? 0, 'extra hour')}`
}

// Reads the gateway's return from the address. The gateway may append `?id=` even
// though the address already has a query, so both spellings are accepted.
function readGatewayReturn(params) {
  const raw = params.get(RETURN_PARAM)
  if (!raw) return null
  const [requestId, extra] = raw.split('?')
  const transactionId = params.get('id') ?? (extra ? new URLSearchParams(extra).get('id') : null)
  return { requestId, transactionId: transactionId && TRANSACTION_ID.test(transactionId) ? transactionId : null }
}

function receiptPath(receiptId) {
  return `/extra-hours/receipts/${encodeURIComponent(receiptId)}`
}

function WalletCard({ balance }) {
  return (
    <Card>
      <Card.Body className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-2 text-small text-ink-muted">
            <Icon name="wallet" size={14} />
            Wallet balance
          </span>
          <span className="font-mono text-title font-semibold text-ink-strong">{formatMoney(balance)}</span>
        </div>
        <p className="max-w-[420px] text-small text-ink-muted">
          A wallet payment takes the whole amount at once. It can&apos;t be split between your wallet and a card.
        </p>
      </Card.Body>
    </Card>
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

function OpenCharge({ charge, onPay, onDefer }) {
  const failed = charge.settlementStatus === SETTLEMENT_STATUS.FAILED
  const cancelled = charge.settlementStatus === SETTLEMENT_STATUS.CANCELLED
  return (
    <section className="flex flex-col gap-3">
      {failed || cancelled ? (
        <Alert
          tone="warning"
          title={failed ? 'Your card payment failed.' : 'Your card payment was cancelled or expired.'}
          action={
            <Button size="sm" icon="refresh" onClick={() => onPay(charge, GATEWAY)}>
              Try again
            </Button>
          }
        >
          Nothing was charged. Pay again, or add the amount to your next installment.
        </Alert>
      ) : null}
      <DataTable
        caption={`Approved extra hours for ${chargeTitle(charge)}`}
        toolbar={
          <>
            <span className="flex flex-wrap items-center gap-2.5">
              <span className="text-section font-semibold text-ink-strong">{chargeTitle(charge)}</span>
              <StatusBadge status={charge.settlementStatus} />
              {charge.approval?.decidedAt ? <span>Approved {formatDate(charge.approval.decidedAt)}</span> : null}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              <Button icon="calendar" onClick={() => onDefer(charge)}>
                Add to next installment
              </Button>
              <Button icon="card" onClick={() => onPay(charge)}>
                Pay now
              </Button>
            </span>
          </>
        }
        columns={COURSE_COLUMNS}
        rows={charge.courses}
        rowKey={(course) => course.courseId}
        empty={{ icon: 'book', title: 'No courses on this request', description: 'Ask your Advisor to check the approved request.' }}
        footer={
          <>
            <span>Total · {plural(charge.totalHours ?? 0, 'extra hour')}</span>
            <span className="font-mono">{formatMoney(charge.totalAmount)}</span>
          </>
        }
      />
      {charge.approval?.note ? <p className="text-small text-ink-muted">Coordinator note: {charge.approval.note}</p> : null}
    </section>
  )
}

function PayNowDialog({ charge, balance, initialMethod, onClose }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const short = balance < charge.totalAmount
  const walletReason = short
    ? `Your wallet has ${formatMoney(balance)}; this payment needs ${formatMoney(charge.totalAmount)}. Payments can't be split.`
    : null
  const [method, setMethod] = useState(initialMethod ?? (short ? GATEWAY : WALLET))
  const [error, setError] = useState(null)

  const refuse = (title) => (refusal) => {
    setError(refusalMessage(refusal))
    if (REFETCH_ON.includes(refusal.code)) refreshStudentPayments(queryClient)
    toast.error(title, { description: refusalMessage(refusal) })
  }

  const wallet = useMutation({
    mutationFn: () => payWithWallet(charge.id),
    onSuccess: ({ charge: paid, walletBalance }) => {
      refreshStudentPayments(queryClient)
      toast.success('Paid from your wallet', {
        description: `${formatMoney(paid.totalAmount)} paid${paid.transactionReference ? `, reference ${paid.transactionReference}` : ''}. Your extra hours are active. Wallet balance: ${formatMoney(walletBalance)}.`,
      })
      onClose()
    },
    onError: refuse("The payment wasn't made"),
  })

  // The browser leaves for the gateway's own checkout page and comes back here.
  const gateway = useMutation({
    mutationFn: () => startGatewayPayment(charge.id, `${window.location.origin}/extra-hours?${RETURN_PARAM}=${encodeURIComponent(charge.id)}`),
    onSuccess: ({ redirectUrl }) => {
      toast.success('Opening the secure card payment page', { description: 'You will come back here when you finish or cancel.' })
      window.location.assign(redirectUrl)
    },
    onError: refuse("The card payment couldn't start"),
  })

  const busy = wallet.isPending || gateway.isPending || gateway.isSuccess
  const confirmReason = method === WALLET ? walletReason : null

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      title={`Pay ${formatMoney(charge.totalAmount)} now?`}
      description={`${chargeTitle(charge)}. The hours activate as soon as the payment is confirmed.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              setError(null)
              if (method === WALLET) wallet.mutate()
              else gateway.mutate()
            }}
            loading={busy}
            disabledReason={confirmReason}
          >
            {method === WALLET ? `Pay ${formatMoney(charge.totalAmount)} from wallet` : 'Continue to card payment'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <span className="text-small font-medium text-ink-strong">Payment method</span>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Payment method">
            <ToggleChip icon="wallet" pressed={method === WALLET} onChange={() => setMethod(WALLET)} disabledReason={walletReason}>
              {labelOf(PAYMENT_METHODS, WALLET)}
            </ToggleChip>
            <ToggleChip icon="card" pressed={method === GATEWAY} onChange={() => setMethod(GATEWAY)}>
              {labelOf(PAYMENT_METHODS, GATEWAY)}
            </ToggleChip>
          </div>
        </div>
        {method === WALLET ? (
          <p className="text-small text-ink-muted">
            {formatMoney(charge.totalAmount)} will be taken from your wallet ({formatMoney(balance)} now, {formatMoney(balance - charge.totalAmount)} after).
          </p>
        ) : (
          <>
            {walletReason ? (
              <Alert tone="warning" title="Not enough in your wallet.">
                {walletReason} You can pay by card or add this amount to your next installment.
              </Alert>
            ) : null}
            <Alert tone="info">
              You will enter your card details on the gateway&apos;s secure page; this app never sees or stores them. While that checkout is open (up to 30 minutes),
              the other options are locked. You come back to this page when you finish or cancel.
            </Alert>
          </>
        )}
        {error ? (
          <Alert tone="danger" title="The server refused the payment.">
            {error}
          </Alert>
        ) : null}
      </div>
    </Modal>
  )
}

function DeferDialog({ charge, onClose }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [error, setError] = useState(null)

  const defer = useMutation({
    mutationFn: () => deferCharge(charge.id),
    onSuccess: ({ charge: deferred }) => {
      refreshStudentPayments(queryClient)
      toast.success('Added to your next installment', {
        description: `${formatMoney(deferred.totalAmount)} will be on your ${deferred.installment ?? 'next'} installment${deferred.deferredChargeReference ? ` (${deferred.deferredChargeReference})` : ''}. Your extra hours are active now.`,
      })
      onClose()
    },
    onError: (refusal) => {
      setError(refusalMessage(refusal))
      if (REFETCH_ON.includes(refusal.code)) refreshStudentPayments(queryClient)
      toast.error("The amount wasn't deferred", { description: refusalMessage(refusal) })
    },
  })

  return (
    <ConfirmDialog
      open
      tone="default"
      icon="calendar"
      onCancel={onClose}
      onConfirm={() => {
        setError(null)
        defer.mutate()
      }}
      loading={defer.isPending}
      error={error}
      title={`Add ${formatMoney(charge.totalAmount)} to your next installment?`}
      description={chargeTitle(charge)}
      confirmLabel="Add to next installment"
    >
      <ul className="flex flex-col gap-2 text-small text-ink">
        <li className="flex items-start gap-2">
          <Icon name="check-circle" className="mt-px text-moss-600" />
          Your {plural(charge.totalHours ?? 0, 'extra hour')} activate now.
        </li>
        <li className="flex items-start gap-2">
          <Icon name="calendar" className="mt-px text-ink-muted" />
          {formatMoney(charge.totalAmount)} goes on your next installment.
        </li>
        <li className="flex items-start gap-2">
          <Icon name="wallet" className="mt-px text-ink-muted" />
          Nothing is charged to your wallet or a card, now or later, for this request.
        </li>
      </ul>
    </ConfirmDialog>
  )
}

// What the gateway answered when the browser came back from the card checkout.
function GatewayReturnBanner({ confirm, onCheckAgain, onRetry }) {
  if (confirm.isPending) {
    return <Alert tone="info" title="Checking your card payment…">This takes a few seconds. Don&apos;t pay again in the meantime.</Alert>
  }
  if (confirm.isSuccess && confirm.data.result === PAID) {
    return (
      <Alert
        tone="success"
        title="Card payment confirmed."
        action={
          confirm.data.receiptId ? (
            <Button size="sm" icon="receipt" to={receiptPath(confirm.data.receiptId)}>
              View receipt
            </Button>
          ) : null
        }
      >
        {formatMoney(confirm.data.charge.totalAmount)} was paid{confirm.data.charge.transactionReference ? `, reference ${confirm.data.charge.transactionReference}` : ''}. Your extra hours are active.
      </Alert>
    )
  }
  if (confirm.isSuccess && confirm.data.result === PENDING) {
    return (
      <Alert
        tone="warning"
        title="Your card payment is still being processed."
        action={
          <Button size="sm" icon="refresh" onClick={onCheckAgain}>
            Check again
          </Button>
        }
      >
        The gateway hasn&apos;t confirmed it yet{confirm.data.expiresAt ? `; the checkout stays open until ${formatTime(confirm.data.expiresAt)}` : ''}. Don&apos;t pay again
        meanwhile.
      </Alert>
    )
  }
  if (confirm.isError) {
    const error = confirm.error
    const retryable = RETRYABLE.includes(error.code)
    return (
      <Alert
        tone={retryable ? 'warning' : 'danger'}
        title={retryable ? "The card payment didn't go through." : "The card payment couldn't be checked."}
        action={
          retryable && onRetry ? (
            <Button size="sm" icon="refresh" onClick={onRetry}>
              Try again
            </Button>
          ) : FINAL_RETURN_ERRORS.includes(error.code) ? null : (
            <Button size="sm" icon="refresh" onClick={onCheckAgain}>
              Check again
            </Button>
          )
        }
      >
        {error.message}
      </Alert>
    )
  }
  return null
}

function historyOption(entry) {
  if (entry.settlementOption === NEXT_INSTALLMENT) return entry.installment ? `${entry.installment} installment` : 'Next installment'
  return labelOf(PAYMENT_METHODS, entry.paymentMethod)
}

function attemptSummary(entry) {
  const attempts = entry.attempts ?? []
  if (!attempts.length) return null
  const last = attempts[attempts.length - 1]
  const lastStatus = String(last.status ?? '').toLowerCase()
  return `${plural(attempts.length, 'card attempt')} · last ${lastStatus}${last.failureReason ? `: ${last.failureReason}` : ''}`
}

const HISTORY_COLUMNS = [
  {
    key: 'request',
    header: 'Request',
    render: (entry) => (
      <span className="flex flex-col py-2">
        <span className="text-ink-strong">{entry.termName || 'Extra hours'}</span>
        <span className="text-caption text-ink-muted">{plural(entry.totalHours ?? 0, 'extra hour')}</span>
      </span>
    ),
  },
  { key: 'amount', header: 'Amount', align: 'right', mono: true, width: '140px', render: (entry) => formatMoney(entry.totalAmount) },
  {
    key: 'option',
    header: 'Option',
    width: '200px',
    render: (entry) => (
      <span className="flex flex-col py-2">
        <span className="text-ink-strong">{labelOf(SETTLEMENT_OPTIONS, entry.settlementOption) ?? 'None confirmed'}</span>
        {historyOption(entry) ? <span className="text-caption text-ink-muted">{historyOption(entry)}</span> : null}
        {attemptSummary(entry) ? <span className="text-caption text-ink-muted">{attemptSummary(entry)}</span> : null}
      </span>
    ),
  },
  {
    key: 'reference',
    header: 'Reference',
    mono: true,
    width: '190px',
    render: (entry) => entry.transactionReference ?? entry.deferredChargeReference ?? <span className="font-sans font-normal text-ink-muted">None</span>,
  },
  { key: 'date', header: 'Date', width: '190px', render: (entry) => formatDateTime(entry.settledAt ?? entry.updatedAt ?? entry.createdAt) },
  {
    key: 'status',
    header: 'Status',
    width: '190px',
    render: (entry) => (
      <span className="flex flex-col items-start gap-1 py-2">
        <StatusBadge status={entry.settlementStatus} />
        {entry.reversals?.map((reversal) => (
          <span key={reversal.id} className="text-caption text-ink-muted">
            {formatMoney(reversal.amount)} reversed {formatDate(reversal.at)}
          </span>
        ))}
      </span>
    ),
  },
  {
    key: 'receipt',
    header: <span className="sr-only">Receipt</span>,
    align: 'right',
    width: '140px',
    render: (entry) =>
      entry.receiptId ? (
        <Button size="sm" variant="ghost" icon="receipt" to={receiptPath(entry.receiptId)}>
          {entry.receiptKind === DEFERRAL || entry.settlementOption === NEXT_INSTALLMENT ? 'Confirmation' : 'Receipt'}
        </Button>
      ) : null,
  },
]

function LoadingView() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading your extra hours">
      <Card>
        <Card.Body className="flex flex-col gap-3">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-6 w-48" />
        </Card.Body>
      </Card>
      <DataTable loading columns={COURSE_COLUMNS} rows={[]} skeletonRows={3} />
    </div>
  )
}

export default function ExtraHoursPaymentPage() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const charges = useQuery({ queryKey: CHARGES_KEY, queryFn: getMyCharges })
  const history = useQuery({ queryKey: HISTORY_KEY, queryFn: getMyPaymentHistory })
  const [paying, setPaying] = useState(null)
  const [deferringId, setDeferringId] = useState(null)

  // The return from the card gateway, read once; the address is then cleaned so a
  // refresh doesn't check the same payment again.
  const [gatewayReturn] = useState(() => readGatewayReturn(params))
  const confirm = useMutation({
    mutationFn: ({ requestId, transactionId }) => confirmGatewayPayment(requestId, transactionId),
    onSuccess: (outcome) => {
      refreshStudentPayments(queryClient)
      if (outcome.result === PAID) toast.success('Card payment confirmed', { description: 'Your extra hours are active.' })
      else toast.info('Card payment still processing', { description: 'Check again in a moment.' })
    },
    onError: (error) => {
      refreshStudentPayments(queryClient)
      toast.error(RETRYABLE.includes(error.code) ? "The card payment didn't go through" : "The card payment couldn't be checked", { description: error.message })
    },
  })
  const { mutate: checkReturn } = confirm
  const checked = useRef(false)
  useEffect(() => {
    if (!gatewayReturn || checked.current) return
    checked.current = true
    checkReturn(gatewayReturn)
    setParams({}, { replace: true })
  }, [gatewayReturn, checkReturn, setParams])

  const all = charges.data?.charges ?? []
  const balance = charges.data?.walletBalance ?? 0
  const open = all.filter(isOpen)
  const blocked = all.filter((charge) => charge.settlementBlock)
  const payingCharge = open.find((charge) => charge.id === paying?.id)
  const deferringCharge = open.find((charge) => charge.id === deferringId)
  const retryCharge = open.find((charge) => charge.id === gatewayReturn?.requestId)

  let body
  if (charges.isPending) {
    body = <LoadingView />
  } else if (charges.isError) {
    body = (
      <Card>
        <ErrorState title="Couldn't load your extra hours" error={charges.error} onRetry={() => charges.refetch()} />
      </Card>
    )
  } else if (all.length === 0) {
    body = (
      <Card>
        <EmptyState compact
          icon="clock"
          title="No approved extra hours"
          description="Extra hours your Coordinator approves appear here to pay or defer."
          action={
            <Button icon="arrow-left" to="/schedule">
              Back to my schedule
            </Button>
          }
        />
      </Card>
    )
  } else {
    body = (
      <div className="flex flex-col gap-6">
        <WalletCard balance={balance} />

        <section className="flex flex-col gap-3" aria-labelledby="open-charges">
          <h2 id="open-charges" className="text-section font-semibold text-ink-strong">
            Awaiting your choice
          </h2>
          {open.map((charge) => <OpenCharge key={charge.id} charge={charge}
            onPay={(item, method) => setPaying({ id: item.id, method })} onDefer={(item) => setDeferringId(item.id)} />)}
          {blocked.map((charge) => (
            <Alert key={charge.id} title={chargeTitle(charge)}>{charge.settlementBlock.message}</Alert>
          ))}
          {!open.length && !blocked.length ? (
            <Alert tone="success" title="Nothing to settle.">
              Every approved extra-hours request has a confirmed payment choice. See the history below.
            </Alert>
          ) : null}
        </section>

        <DataTable
          caption="Extra-hours payments and deferred charges, most recent first"
          toolbar={
            <>
              <span className="text-section font-semibold text-ink-strong">Payment and deferral history</span>
              {history.isSuccess ? <span>{plural(history.data.length, 'record')}</span> : null}
            </>
          }
          columns={HISTORY_COLUMNS}
          rows={history.data ?? []}
          rowKey={(entry) => entry.id}
          loading={history.isPending}
          error={history.isError ? history.error : null}
          errorTitle="Couldn't load your payment history"
          onRetry={() => history.refetch()}
          skeletonRows={3}
          empty={{ icon: 'history', title: 'No payments or deferrals yet', description: 'Payments and deferrals appear here with their receipts.' }}
        />
      </div>
    )
  }

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Extra-hours payment"
        meta={['Approved extra hours count only after you pay now or add them to your next installment']}
        actions={
          charges.isSuccess ? (
            <Button
              icon="refresh"
              onClick={() => {
                refreshStudentPayments(queryClient)
              }}
              loading={charges.isFetching || history.isFetching}
            >
              Refresh
            </Button>
          ) : null
        }
      />

      {gatewayReturn ? (
        <GatewayReturnBanner
          confirm={confirm}
          onCheckAgain={() => checkReturn(gatewayReturn)}
          onRetry={retryCharge ? () => setPaying({ id: retryCharge.id, method: GATEWAY }) : undefined}
        />
      ) : null}

      {body}
      <MyExtraHoursRequests />

      {payingCharge ? <PayNowDialog charge={payingCharge} balance={balance} initialMethod={paying.method} onClose={() => setPaying(null)} /> : null}
      {deferringCharge ? <DeferDialog charge={deferringCharge} onClose={() => setDeferringId(null)} /> : null}
    </>
  )
}

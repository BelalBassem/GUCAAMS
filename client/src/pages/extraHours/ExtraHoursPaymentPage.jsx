import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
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
import { PAYMENT_ERRORS, deferCharge, getMyCharges, payWithWallet } from '../../services/paymentService.js'
import { formatDate, formatDateTime, formatMoney, formatTime, plural } from '../../utils/formatters.js'
import { PAYMENT_METHODS, SETTLEMENT_OPTIONS, SETTLEMENT_STATUS } from '../../utils/statuses.js'

// Extra-hours payment (Loay; reqs 88, 90, 91, 92, 93, 97). Advising Student only.
// Every approved extra-hours request with its itemized price, the wallet balance,
// the Pay now / Add to next installment choice and the settlement history.
// Contract: services/paymentService.js (agreed with Mariam). The charge id is the
// extra-hours request id.

const CHARGES_KEY = ['payments', 'me']
const BREADCRUMBS = [{ label: 'My schedule', to: '/schedule' }, { label: 'Extra-hours payment' }]
const WALLET = 'WALLET'
const GATEWAY = 'GATEWAY'
const NEXT_INSTALLMENT = 'NEXT_INSTALLMENT'

// Refusals after which the page's view of the charge or the wallet is stale.
const REFETCH_ON = [
  PAYMENT_ERRORS.INSUFFICIENT_BALANCE,
  PAYMENT_ERRORS.CHOICE_ALREADY_MADE,
  PAYMENT_ERRORS.CHARGE_CANCELLED,
  PAYMENT_ERRORS.PAYMENT_IN_PROGRESS,
  PAYMENT_ERRORS.NEXT_INSTALLMENT_UNAVAILABLE,
]

// Card payment stays off until the page can confirm the gateway's answer on return
// (paymentService has no gateway-return call yet). Starting a checkout that cannot be
// confirmed would lock the other options for 30 minutes and never mark it Paid.
const GATEWAY_UNAVAILABLE_REASON = "Card payment can't be confirmed yet. Pay from your wallet or add it to your next installment."

const labelOf = (options, value) => options.find((option) => option.value === value)?.label ?? null

// The same rule the server applies: an option can still be chosen while nothing is
// confirmed, or after a gateway payment failed or was cancelled. A deferred charge
// cancelled by the university is final.
function isOpen(charge) {
  const status = charge.settlementStatus
  if (status === SETTLEMENT_STATUS.AWAITING_PAYMENT_CHOICE || status === SETTLEMENT_STATUS.FAILED) return true
  return status === SETTLEMENT_STATUS.CANCELLED && charge.settlementOption !== NEXT_INSTALLMENT
}

// The server's reason, plus when an open checkout lets go of the charge.
function refusalMessage(error) {
  if (error.code === PAYMENT_ERRORS.PAYMENT_IN_PROGRESS && error.details?.expiresAt) {
    return `${error.message} You can choose again after ${formatTime(error.details.expiresAt)}, or finish that payment first.`
  }
  return error.message
}

function chargeTitle(charge) {
  return `${charge.termName || 'Extra hours'} · ${plural(charge.totalHours, 'extra hour')}`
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
        <Alert tone="warning" title={failed ? 'Your card payment failed.' : 'Your card payment was cancelled or expired.'}>
          Nothing was charged. Choose Pay now or Add to next installment to try again.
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
            <span>Total · {plural(charge.totalHours, 'extra hour')}</span>
            <span className="font-mono">{formatMoney(charge.totalAmount)}</span>
          </>
        }
      />
      <p className="text-small text-ink-muted">
        These hours stay inactive, and the request stays Awaiting Payment Choice, until you confirm Pay now or Add to next installment.
        {charge.approval?.note ? ` Coordinator note: ${charge.approval.note}` : ''}
      </p>
    </section>
  )
}

function PayNowDialog({ charge, balance, onClose, onPaid }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const short = balance < charge.totalAmount
  const walletReason = short
    ? `Your wallet has ${formatMoney(balance)}; this payment needs ${formatMoney(charge.totalAmount)}. Payments can't be split.`
    : null
  const [method, setMethod] = useState(short ? null : WALLET)
  const [error, setError] = useState(null)

  const pay = useMutation({
    mutationFn: () => payWithWallet(charge.id),
    onSuccess: ({ charge: paid, walletBalance }) => {
      queryClient.invalidateQueries({ queryKey: CHARGES_KEY })
      toast.success('Paid from your wallet', {
        description: `${formatMoney(paid.totalAmount)} paid${paid.transactionReference ? `, reference ${paid.transactionReference}` : ''}. Your extra hours are active. Wallet balance: ${formatMoney(walletBalance)}.`,
      })
      onPaid()
    },
    onError: (refusal) => {
      setError(refusalMessage(refusal))
      if (REFETCH_ON.includes(refusal.code)) queryClient.invalidateQueries({ queryKey: CHARGES_KEY })
      toast.error("The payment wasn't made", { description: refusalMessage(refusal) })
    },
  })

  const confirmReason = method === WALLET ? walletReason : method === GATEWAY ? GATEWAY_UNAVAILABLE_REASON : 'Choose how to pay.'

  return (
    <Modal
      open
      onClose={onClose}
      busy={pay.isPending}
      title={`Pay ${formatMoney(charge.totalAmount)} now?`}
      description={`${chargeTitle(charge)}. The hours activate as soon as the payment is confirmed.`}
      icon={
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-ember-50 text-ember-600">
          <Icon name="card" size={20} />
        </span>
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pay.isPending}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => { setError(null); pay.mutate() }} loading={pay.isPending} disabledReason={confirmReason}>
            Pay {formatMoney(charge.totalAmount)}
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
            <ToggleChip icon="card" pressed={method === GATEWAY} onChange={() => setMethod(GATEWAY)} disabledReason={GATEWAY_UNAVAILABLE_REASON}>
              {labelOf(PAYMENT_METHODS, GATEWAY)}
            </ToggleChip>
          </div>
        </div>
        {walletReason ? (
          <Alert tone="warning" title="Not enough in your wallet.">
            {walletReason} You can add this amount to your next installment instead.
          </Alert>
        ) : (
          <p className="text-small text-ink-muted">
            {formatMoney(charge.totalAmount)} will be taken from your wallet ({formatMoney(balance)} now, {formatMoney(balance - charge.totalAmount)} after).
          </p>
        )}
        <Alert tone="info">{GATEWAY_UNAVAILABLE_REASON} Card details are never typed into or stored by this app.</Alert>
        {error ? (
          <Alert tone="danger" title="The server refused the payment.">
            {error}
          </Alert>
        ) : null}
      </div>
    </Modal>
  )
}

function DeferDialog({ charge, onClose, onDeferred }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [error, setError] = useState(null)

  const defer = useMutation({
    mutationFn: () => deferCharge(charge.id),
    onSuccess: ({ charge: deferred }) => {
      queryClient.invalidateQueries({ queryKey: CHARGES_KEY })
      toast.success('Added to your next installment', {
        description: `${formatMoney(deferred.totalAmount)} will be on your ${deferred.installment ?? 'next'} installment${deferred.deferredChargeReference ? ` (${deferred.deferredChargeReference})` : ''}. Your extra hours are active now.`,
      })
      onDeferred()
    },
    onError: (refusal) => {
      setError(refusalMessage(refusal))
      if (REFETCH_ON.includes(refusal.code)) queryClient.invalidateQueries({ queryKey: CHARGES_KEY })
      toast.error("The amount wasn't deferred", { description: refusalMessage(refusal) })
    },
  })

  return (
    <ConfirmDialog
      open
      tone="default"
      icon="calendar"
      onCancel={onClose}
      onConfirm={() => { setError(null); defer.mutate() }}
      loading={defer.isPending}
      error={error}
      title={`Add ${formatMoney(charge.totalAmount)} to your next installment?`}
      description={chargeTitle(charge)}
      confirmLabel="Add to next installment"
    >
      <ul className="flex flex-col gap-2 text-small text-ink">
        <li className="flex items-start gap-2">
          <Icon name="check-circle" className="mt-px text-moss-600" />
          Your {plural(charge.totalHours, 'extra hour')} activate now.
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

const HISTORY_COLUMNS = [
  {
    key: 'request',
    header: 'Request',
    render: (charge) => (
      <span className="flex flex-col py-2">
        <span className="text-ink-strong">{charge.termName || 'Extra hours'}</span>
        <span className="text-caption text-ink-muted">{plural(charge.totalHours, 'extra hour')}</span>
      </span>
    ),
  },
  { key: 'amount', header: 'Amount', align: 'right', mono: true, width: '140px', render: (charge) => formatMoney(charge.totalAmount) },
  {
    key: 'option',
    header: 'Option',
    width: '170px',
    render: (charge) => (
      <span className="flex flex-col py-2">
        <span className="text-ink-strong">{labelOf(SETTLEMENT_OPTIONS, charge.settlementOption) ?? 'None confirmed'}</span>
        {charge.settlementOption === NEXT_INSTALLMENT ? (
          <span className="text-caption text-ink-muted">{charge.installment ? `${charge.installment} installment` : 'Next installment'}</span>
        ) : charge.paymentMethod ? (
          <span className="text-caption text-ink-muted">{labelOf(PAYMENT_METHODS, charge.paymentMethod)}</span>
        ) : null}
      </span>
    ),
  },
  {
    key: 'reference',
    header: 'Reference',
    mono: true,
    width: '190px',
    render: (charge) => charge.transactionReference ?? charge.deferredChargeReference ?? <span className="font-sans font-normal text-ink-muted">None</span>,
  },
  { key: 'date', header: 'Date', width: '190px', render: (charge) => formatDateTime(charge.settledAt ?? charge.createdAt) },
  { key: 'status', header: 'Status', width: '190px', render: (charge) => <StatusBadge status={charge.settlementStatus} /> },
  {
    key: 'receipt',
    header: <span className="sr-only">Receipt</span>,
    align: 'right',
    width: '130px',
    render: (charge) =>
      charge.receiptId ? (
        <Button size="sm" variant="ghost" icon="receipt" to={`/extra-hours/receipts/${charge.requestId}`}>
          {charge.settlementOption === NEXT_INSTALLMENT ? 'Confirmation' : 'Receipt'}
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
  const query = useQuery({ queryKey: CHARGES_KEY, queryFn: getMyCharges })
  const [paying, setPaying] = useState(null)
  const [deferring, setDeferring] = useState(null)

  const charges = query.data?.charges ?? []
  const balance = query.data?.walletBalance ?? 0
  const open = charges.filter(isOpen)
  const history = charges.filter((charge) => charge.settlementStatus !== SETTLEMENT_STATUS.AWAITING_PAYMENT_CHOICE)

  let body
  if (query.isPending) {
    body = <LoadingView />
  } else if (query.isError) {
    body = (
      <Card>
        <ErrorState title="Couldn't load your extra hours" error={query.error} onRetry={() => query.refetch()} />
      </Card>
    )
  } else if (charges.length === 0) {
    body = (
      <Card>
        <EmptyState
          icon="clock"
          title="No approved extra hours"
          description="When your Advisor requests extra hours for you and the Coordinator approves them, the amount to settle appears here."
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
          {open.length ? (
            open.map((charge) => <OpenCharge key={charge.id} charge={charge} onPay={setPaying} onDefer={setDeferring} />)
          ) : (
            <Alert tone="success" title="Nothing to settle.">
              Every approved extra-hours request has a confirmed payment choice. See the history below.
            </Alert>
          )}
        </section>

        <DataTable
          caption="Extra-hours payments and deferred charges, newest first"
          toolbar={
            <>
              <span className="text-section font-semibold text-ink-strong">Payment and deferral history</span>
              <span>{plural(history.length, 'record')}</span>
            </>
          }
          columns={HISTORY_COLUMNS}
          rows={history}
          rowKey={(charge) => charge.id}
          empty={{ icon: 'history', title: 'No payments or deferrals yet', description: 'Once you pay or defer an approved request, it is listed here with its receipt.' }}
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
          query.isSuccess ? (
            <Button icon="refresh" onClick={() => query.refetch()} loading={query.isFetching}>
              Refresh
            </Button>
          ) : null
        }
      />

      {body}

      {paying ? <PayNowDialog charge={paying} balance={balance} onClose={() => setPaying(null)} onPaid={() => setPaying(null)} /> : null}
      {deferring ? <DeferDialog charge={deferring} onClose={() => setDeferring(null)} onDeferred={() => setDeferring(null)} /> : null}
    </>
  )
}

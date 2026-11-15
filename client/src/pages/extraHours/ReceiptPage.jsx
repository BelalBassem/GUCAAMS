import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router-dom'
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
import { useToast } from '../../hooks/useToast.js'
import { downloadReceiptPdf, getReceipt } from '../../services/paymentService.js'
import { formatDate, formatDateTime, formatMoney, plural } from '../../utils/formatters.js'
import { PAYMENT_METHODS, SETTLEMENT_STATUS } from '../../utils/statuses.js'

// Payment receipt / deferred-payment confirmation (Loay; req 94). Advising Student only.
// /extra-hours/receipts/:receiptId, where receiptId is the receipt number 'RCPT-2026-...'.
// Contract: paymentService.getReceipt and downloadReceiptPdf (agreed with Mariam).
// A deferral is never labelled as paid: it has no payment method or transaction
// reference, only the installment, the amount due and the confirmation date.

const BACK = { label: 'Extra-hours payment', to: '/extra-hours' }
const DEFERRAL = 'DEFERRAL'
const NOT_FOUND = ['RECEIPT_NOT_FOUND', 'INVALID_ID']
const FALLBACK_TITLES = { PAYMENT: 'Payment receipt', DEFERRAL: 'Deferred-payment confirmation' }

const methodLabel = (value) => PAYMENT_METHODS.find((method) => method.value === value)?.label ?? 'Not recorded'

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

// A later refund or cancellation changes the charge's status after the receipt was issued.
function laterChange(receipt) {
  if (receipt.status === SETTLEMENT_STATUS.REFUNDED) return 'This payment was refunded to your wallet after this receipt was issued.'
  if (receipt.status === SETTLEMENT_STATUS.CANCELLED) return 'The university cancelled this deferred charge after it was confirmed. Nothing is due for it.'
  return null
}

function LoadingView() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading the receipt">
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

function ReceiptBody({ receipt }) {
  const deferral = receipt.kind === DEFERRAL
  const change = laterChange(receipt)
  return (
    <div className="flex flex-col gap-5">
      <Alert tone={deferral ? 'info' : 'success'} title={deferral ? 'Not paid yet.' : 'Paid in full.'}>
        {receipt.statement ??
          (deferral
            ? `${formatMoney(receipt.amountDue ?? receipt.totalAmount)} will be added to your ${receipt.installment ?? 'next'} installment.`
            : `${formatMoney(receipt.totalAmount)} by ${methodLabel(receipt.paymentMethod).toLowerCase()}.`)}
      </Alert>
      {change ? <Alert tone="warning">{change}</Alert> : null}

      <Card>
        <Card.Header
          title={receipt.title ?? FALLBACK_TITLES[receipt.kind] ?? 'Receipt'}
          description={`Number ${receipt.receiptNumber ?? receipt.id}`}
          actions={<StatusBadge status={receipt.status} />}
        />
        <Card.Body>
          <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Student">{receipt.student?.fullName ?? 'Not recorded'}</Detail>
            <Detail label="Student ID" mono>
              {receipt.student?.studentId ?? 'Not recorded'}
            </Detail>
            <Detail label="Term">{receipt.termName || 'Not recorded'}</Detail>
            <Detail label="Extra hours">{plural(receipt.totalHours ?? 0, 'extra hour')}</Detail>
            <Detail label={deferral ? 'Confirmed on' : 'Paid on'}>{formatDateTime(receipt.confirmedAt ?? receipt.issuedAt)}</Detail>
            <Detail label="Issued on">{formatDate(receipt.issuedAt)}</Detail>
            {deferral ? (
              <>
                <Detail label="Installment">{receipt.installment ?? 'Next installment'}</Detail>
                <Detail label="Amount due" mono>
                  {formatMoney(receipt.amountDue ?? receipt.totalAmount)}
                </Detail>
                <Detail label="Deferred-charge reference" mono>
                  {receipt.deferredChargeReference ?? 'Not recorded'}
                </Detail>
              </>
            ) : (
              <>
                <Detail label="Payment method">{methodLabel(receipt.paymentMethod)}</Detail>
                <Detail label="Amount paid" mono>
                  {formatMoney(receipt.totalAmount)}
                </Detail>
                <Detail label="Transaction reference" mono>
                  {receipt.transactionReference ?? 'Not recorded'}
                </Detail>
                {receipt.gatewayTransactionId ? (
                  <Detail label="Gateway transaction ID" mono>
                    {receipt.gatewayTransactionId}
                  </Detail>
                ) : null}
              </>
            )}
          </dl>
        </Card.Body>
      </Card>

      <DataTable
        caption="Courses on this extra-hours request"
        toolbar={<span className="text-section font-semibold text-ink-strong">Courses</span>}
        columns={COURSE_COLUMNS}
        rows={receipt.courses ?? []}
        rowKey={(course) => course.courseId ?? course.code}
        empty={{ icon: 'book', title: 'No courses recorded', description: 'This receipt lists no courses.' }}
        footer={
          <>
            <span>{deferral ? 'Amount due' : 'Total paid'}</span>
            <span className="font-mono">{formatMoney(deferral ? (receipt.amountDue ?? receipt.totalAmount) : receipt.totalAmount)}</span>
          </>
        }
      />
    </div>
  )
}

export default function ReceiptPage() {
  const { receiptId } = useParams()
  const toast = useToast()
  const [downloading, setDownloading] = useState(false)
  const query = useQuery({ queryKey: ['payments', 'receipt', receiptId], queryFn: () => getReceipt(receiptId) })
  const receipt = query.data
  const fileName = receipt?.receiptNumber ?? receiptId

  const download = async () => {
    if (downloading) return
    setDownloading(true)
    try {
      const blob = await downloadReceiptPdf(receiptId)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${fileName}.pdf`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
      toast.success('Receipt downloaded', { description: `${fileName}.pdf` })
    } catch (failure) {
      toast.error("Couldn't download the receipt", { description: failure?.message ?? 'Try again.' })
    } finally {
      setDownloading(false)
    }
  }

  // The browser names a saved PDF after the document title.
  const print = () => {
    const title = document.title
    document.title = fileName
    const restoreTitle = () => {
      document.title = title
    }
    window.addEventListener('afterprint', restoreTitle, { once: true })
    try {
      window.print()
    } catch (failure) {
      window.removeEventListener('afterprint', restoreTitle)
      restoreTitle()
      toast.error("Couldn't print the receipt", { description: failure.message })
    }
  }

  let body
  if (query.isPending) {
    body = <LoadingView />
  } else if (query.isError && NOT_FOUND.includes(query.error.code)) {
    body = (
      <Card>
        <EmptyState
          tone="danger"
          icon="receipt"
          title="Receipt not found"
          description={`${query.error.message}. Open your receipts from the payment history.`}
          action={
            <Button icon="arrow-left" to={BACK.to}>
              Back to extra-hours payment
            </Button>
          }
        />
      </Card>
    )
  } else if (query.isError) {
    body = (
      <Card>
        <ErrorState title="Couldn't load the receipt" error={query.error} onRetry={() => query.refetch()} />
      </Card>
    )
  } else {
    body = <ReceiptBody receipt={receipt} />
  }

  return (
    <>
      <div className="print:hidden">
        <PageHeader
          back={BACK}
          title={receipt ? (receipt.title ?? FALLBACK_TITLES[receipt.kind] ?? 'Receipt') : 'Receipt'}
          meta={receipt ? [receipt.receiptNumber ?? receipt.id, receipt.termName] : []}
          actions={
            receipt ? (
              <>
                <Button icon="print" onClick={print}>
                  Print
                </Button>
                <Button variant="primary" icon="download" onClick={download} loading={downloading}>
                  Download PDF
                </Button>
              </>
            ) : null
          }
        />
      </div>
      {body}
    </>
  )
}

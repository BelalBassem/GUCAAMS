import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { cn } from '../../utils/cn.js'
import { formatDate, formatMoney, formatTime } from '../../utils/formatters.js'

// ---------------------------------------------------------------------------
// TEMPORARY MOCK - replace this whole block with the shared service.
// The backend has GET /wallet/balance and GET /wallet/transactions (Mariam),
// but there is no walletService.js yet (frontend: Omar). Once it exists, delete
// this block and import getWalletBalance and getWalletTransactions from
// '../../services/walletService.js'. Nothing else in this file changes.
//
// Server today:
//   GET /wallet/balance                       -> { balance, currency }
//   GET /wallet/transactions?page=&limit=     -> { transactions: [{ _id, amount, type ('credit' | 'debit'),
//                                                  description, referenceId, createdAt }], pagination: { total, page, pages } }
// Shape this page expects from the service:
//   getWalletBalance()                        -> { balance, currency }
//   getWalletTransactions({ page, pageSize }) -> { transactions: [{ id, createdAt, description, reference,
//                                                  type ('CREDIT' | 'DEBIT'), amount, balanceAfter }], total }
// Missing on the server: balanceAfter (the resulting balance, req 89). Asked of Mariam.
// ---------------------------------------------------------------------------
const daysAgo = (days, hour = 10) => {
  const date = new Date()
  date.setDate(date.getDate() - days)
  date.setHours(hour, 15, 0, 0)
  return date.toISOString()
}

// Newest first, as the server sorts them.
const MOCK_TRANSACTIONS = [
  { id: 't6', createdAt: daysAgo(1, 14), description: 'Refund for dropped extra hours', reference: 'REQ-2026-0418', type: 'CREDIT', amount: 750, balanceAfter: 1450 },
  { id: 't5', createdAt: daysAgo(4, 11), description: 'Payment for extra credit hours', reference: 'PAY-2026-0193', type: 'DEBIT', amount: 1200, balanceAfter: 700 },
  { id: 't4', createdAt: daysAgo(9, 9), description: 'Refund for cancelled slot change', reference: 'REQ-2026-0377', type: 'CREDIT', amount: 300, balanceAfter: 1900 },
  { id: 't3', createdAt: daysAgo(15, 13), description: 'Payment for summer course', reference: 'PAY-2026-0121', type: 'DEBIT', amount: 400, balanceAfter: 1600 },
  { id: 't2', createdAt: daysAgo(30, 10), description: 'Refund for overpaid installment', reference: 'PAY-2026-0087', type: 'CREDIT', amount: 1000, balanceAfter: 2000 },
  { id: 't1', createdAt: daysAgo(45, 12), description: 'Initial account funding', reference: null, type: 'CREDIT', amount: 1000, balanceAfter: 1000 },
]

const wait = (data) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(data)), 350))

function getWalletBalance() {
  return wait({ balance: MOCK_TRANSACTIONS[0].balanceAfter, currency: 'EGP' })
}

function getWalletTransactions({ page, pageSize }) {
  const start = (page - 1) * pageSize
  return wait({ transactions: MOCK_TRANSACTIONS.slice(start, start + pageSize), total: MOCK_TRANSACTIONS.length })
}
// --------------------------- end of temporary mock ---------------------------

const PAGE_SIZE = 10
const BREADCRUMBS = [{ label: 'Academics' }, { label: 'Wallet' }]
const CREDIT = 'CREDIT'

function Stat({ label, value, help, icon, loading }) {
  return (
    <Card>
      <Card.Body className="flex flex-col gap-1.5">
        <span className="flex items-center gap-2 text-small text-ink-muted">
          <Icon name={icon} size={14} />
          {label}
        </span>
        {loading ? <Skeleton className="h-7 w-40" /> : <span className="font-mono text-title font-semibold text-ink-strong">{value}</span>}
        <span className="text-caption text-ink-muted">{help}</span>
      </Card.Body>
    </Card>
  )
}

// Wallet (req 89): the advising student's balance, and the history of refund
// credits and payment debits with amount, date, related request or payment,
// and the resulting balance.
export default function WalletPage() {
  // The page of the history lives in the URL, so a refresh keeps it.
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)

  const balance = useQuery({ queryKey: ['wallet', 'balance'], queryFn: getWalletBalance })
  const history = useQuery({
    queryKey: ['wallet', 'transactions', page],
    queryFn: () => getWalletTransactions({ page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  })

  const transactions = history.data?.transactions ?? []
  const lastTransaction = page === 1 ? transactions[0] : null

  const columns = [
    {
      key: 'date',
      header: 'Date',
      width: '170px',
      render: (t) => (
        <span className="flex flex-col py-2">
          <span className="text-ink-strong">{formatDate(t.createdAt)}</span>
          <span className="font-mono text-caption text-ink-muted">{formatTime(t.createdAt)}</span>
        </span>
      ),
    },
    {
      key: 'description',
      header: 'Related request or payment',
      render: (t) => (
        <span className="flex flex-col py-2">
          <span className="text-ink-strong">{t.description}</span>
          {t.reference ? <span className="font-mono text-caption text-ink-muted">{t.reference}</span> : <span className="text-caption text-ink-muted">No reference</span>}
        </span>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      width: '140px',
      render: (t) => (t.type === CREDIT ? <Badge tone="success">Refund credit</Badge> : <Badge tone="neutral">Payment debit</Badge>),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      mono: true,
      width: '160px',
      render: (t) => <span className={cn(t.type === CREDIT ? 'text-moss-600' : 'text-ink-strong')}>{formatMoney(t.type === CREDIT ? t.amount : -t.amount, { sign: true })}</span>,
    },
    {
      key: 'balanceAfter',
      header: 'Resulting balance',
      align: 'right',
      mono: true,
      width: '170px',
      render: (t) => formatMoney(t.balanceAfter),
    },
  ]

  return (
    <>
      <PageHeader breadcrumbs={BREADCRUMBS} title="Wallet" meta={['Refunds are credited here; payments are debited from it']} />

      {balance.error ? (
        <Card>
          <ErrorState compact title="Couldn't load your balance" error={balance.error} onRetry={balance.refetch} />
        </Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-3">
          <Stat icon="wallet" label="Current balance" loading={balance.isPending} value={balance.data ? formatMoney(balance.data.balance) : null} help="Available for your next payment." />
          <Stat
            icon="history"
            label="Last movement"
            loading={history.isPending}
            value={lastTransaction ? formatMoney(lastTransaction.type === CREDIT ? lastTransaction.amount : -lastTransaction.amount, { sign: true }) : 'None'}
            help={lastTransaction ? `${lastTransaction.description}, ${formatDate(lastTransaction.createdAt)}` : 'No transactions yet.'}
          />
          <Stat icon="receipt" label="Transactions" loading={history.isPending} value={history.data ? history.data.total.toLocaleString('en-US') : null} help="Refund credits and payment debits since your account opened." />
        </div>
      )}

      <DataTable
        caption="Wallet transaction history, newest first"
        toolbar={<span className="text-section font-semibold text-ink-strong">Transaction history</span>}
        columns={columns}
        rows={transactions}
        rowKey={(t) => t.id}
        loading={history.isPending}
        error={history.error}
        errorTitle="Couldn't load your transactions"
        onRetry={history.refetch}
        skeletonRows={6}
        page={page}
        pageSize={PAGE_SIZE}
        total={history.data?.total ?? 0}
        onPageChange={(next) => setParams(next > 1 ? { page: String(next) } : {}, { replace: true })}
        empty={{ icon: 'wallet', title: 'No transactions yet', description: 'Refunds credited to you and payments you make from your wallet will appear here.' }}
      />
    </>
  )
}

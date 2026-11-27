import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import Icon from '../../components/ui/Icon.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { getWalletBalance, getWalletTransactions } from '../../services/walletService.js'
import { cn } from '../../utils/cn.js'
import { formatDate, formatMoney, formatTime } from '../../utils/formatters.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

const BREADCRUMBS = [{ label: 'Academics' }, { label: 'Wallet' }]
const CREDIT = 'CREDIT'

function Stat({ label, value, help, icon }) {
  return (
    <Card>
      <Card.Body className="flex flex-col gap-1.5">
        <span className="flex items-center gap-2 text-small text-ink-muted">
          <Icon name={icon} size={14} />
          {label}
        </span>
        <span className="font-mono text-title font-semibold text-ink-strong">{value}</span>
        <span className="text-caption text-ink-muted">{help}</span>
      </Card.Body>
    </Card>
  )
}

// Wallet (req 89): the signed-in student's balance and every refund credit and
// payment debit, newest first, from GET /wallet/balance and /wallet/transactions.
// The whole history is read once (walletService works out each resulting
// balance); paging only changes the view.
export default function WalletPage() {
  const [pageSize, tableRef] = useTablePageSize()
  const balanceQuery = useQuery({ queryKey: ['wallet', 'balance'], queryFn: getWalletBalance })
  const historyQuery = useQuery({ queryKey: ['wallet', 'transactions'], queryFn: getWalletTransactions })
  // The page of the history lives in the URL, so a refresh keeps it.
  const [params, setParams] = useSearchParams()
  const all = historyQuery.data ?? []
  const requestedPage = Number(params.get('page'))
  const pageCount = Math.max(1, Math.ceil(all.length / pageSize))
  const page = Math.min(pageCount, Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1)
  const transactions = all.slice((page - 1) * pageSize, page * pageSize)
  const lastTransaction = all[0] ?? null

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

      {balanceQuery.error ? (
        <Card>
          <ErrorState title="Couldn't load your wallet balance" error={balanceQuery.error} onRetry={balanceQuery.refetch} />
        </Card>
      ) : balanceQuery.isPending || historyQuery.isPending ? (
        <div className="grid gap-5 md:grid-cols-3" aria-busy="true" aria-label="Loading your wallet">
          <Skeleton className="h-28 w-full rounded-lg" />
          <Skeleton className="h-28 w-full rounded-lg" />
          <Skeleton className="h-28 w-full rounded-lg" />
        </div>
      ) : (
        <div className="grid gap-5 md:grid-cols-3">
          <Stat icon="wallet" label="Current balance" value={formatMoney(balanceQuery.data.balance)} help="Available for your next payment." />
          <Stat
            icon="history"
            label="Last movement"
            value={lastTransaction ? formatMoney(lastTransaction.type === CREDIT ? lastTransaction.amount : -lastTransaction.amount, { sign: true }) : 'None'}
            help={lastTransaction ? `${lastTransaction.description}, ${formatDate(lastTransaction.createdAt)}` : 'No transactions yet.'}
          />
          <Stat icon="receipt" label="Transactions" value={historyQuery.error ? 'Unavailable' : all.length.toLocaleString('en-US')} help="Refund credits and payment debits since your account opened." />
        </div>
      )}

      <DataTable
        caption="Wallet transaction history, newest first"
        toolbar={<span className="text-section font-semibold text-ink-strong">Transaction history</span>}
        columns={columns}
        rows={transactions}
        rowKey={(t) => t.id}
        page={page}
        ref={tableRef}
        pageSize={pageSize}
        total={all.length}
        onPageChange={(next) => setParams(next > 1 ? { page: String(next) } : {}, { replace: true })}
        loading={historyQuery.isPending}
        error={historyQuery.error}
        onRetry={historyQuery.refetch}
        errorTitle="Couldn't load your transactions"
        empty={{ icon: 'wallet', title: 'No transactions yet', description: 'Refunds credited to you and payments you make from your wallet will appear here.' }}
      />
    </>
  )
}

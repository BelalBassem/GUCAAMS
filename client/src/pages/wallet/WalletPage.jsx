import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Card from '../../components/ui/Card.jsx'
import Icon from '../../components/ui/Icon.jsx'
import { createInitialWallet } from '../../mocks/wallet.js'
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

// Wallet (req 89): fixed sample balance and transactions held in initial state.
// Paging changes only the view; wallet data is never fetched or written.
export default function WalletPage() {
  const [pageSize, tableRef] = useTablePageSize()
  const [wallet] = useState(createInitialWallet)
  // The page of the history lives in the URL, so a refresh keeps it.
  const [params, setParams] = useSearchParams()
  const all = wallet.transactions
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
      <PageHeader breadcrumbs={BREADCRUMBS} title="Wallet" badge={<Badge tone="outline" dot={false}>Sample data</Badge>} meta={['Refunds are credited here; payments are debited from it']} />

      <div className="grid gap-5 md:grid-cols-3">
        <Stat icon="wallet" label="Current balance" value={formatMoney(wallet.balance)} help="Available for your next payment." />
        <Stat
          icon="history"
          label="Last movement"
          value={lastTransaction ? formatMoney(lastTransaction.type === CREDIT ? lastTransaction.amount : -lastTransaction.amount, { sign: true }) : 'None'}
          help={lastTransaction ? `${lastTransaction.description}, ${formatDate(lastTransaction.createdAt)}` : 'No transactions yet.'}
        />
        <Stat icon="receipt" label="Transactions" value={all.length.toLocaleString('en-US')} help="Refund credits and payment debits since your account opened." />
      </div>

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
        empty={{ icon: 'wallet', title: 'No transactions yet', description: 'Refunds credited to you and payments you make from your wallet will appear here.' }}
      />
    </>
  )
}

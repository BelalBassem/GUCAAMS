import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import CopyText from '../../components/CopyText.jsx'
import DataTable from '../../components/DataTable.jsx'
import DateRangeFilter from '../../components/DateRangeFilter.jsx'
import ExportCsvButton from '../../components/ExportCsvButton.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import ReportDataToggle from '../../components/ReportDataToggle.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import { getFinancialRecords } from '../../services/financialService.js'
import { getDemoFinancialRecords } from '../../mocks/reportData.js'
import { isValidDateRange } from '../../utils/dateRange.js'
import { formatDateTime, formatMoney, plural } from '../../utils/formatters.js'
import { PAYMENT_METHODS, SETTLEMENT_OPTIONS, SETTLEMENT_STATUS, statusLabel } from '../../utils/statuses.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

// Financial records (Loay; reqs 98, 99, 100, 127). Coordinator and Administrator.
// Every extra-hours charge on which a student made a choice. Search and filters are
// sent to the server and kept in the URL, so a refresh or the detail page's Back link
// restores them. The server returns every match (no pages), so the CSV export holds
// exactly the rows shown. Contract: services/financialService.js (agreed with Mariam).

const FILTER_KEYS = ['search', 'settlementOption', 'status', 'fromDate', 'toDate']
const BREADCRUMBS = [{ label: 'Students', to: '/students' }, { label: 'Financial records' }]

// A record always has a confirmed choice or an attempt, never Awaiting Payment Choice.
const STATUS_FILTER = [
  SETTLEMENT_STATUS.PAID,
  SETTLEMENT_STATUS.DEFERRED_TO_NEXT_INSTALLMENT,
  SETTLEMENT_STATUS.FAILED,
  SETTLEMENT_STATUS.CANCELLED,
  SETTLEMENT_STATUS.REFUNDED,
].map((value) => ({ value, label: statusLabel(value) }))

const labelOf = (options, value) => options.find((option) => option.value === value)?.label ?? ''
const referenceOf = (record) => record.transactionReference ?? record.deferredChargeReference ?? ''

const COLUMNS = [
  {
    key: 'student',
    header: 'Student',
    render: (record) => (
      <span className="flex flex-col py-2">
        <span className="font-medium text-ink-strong">{record.student?.fullName ?? 'Unavailable student'}</span>
        <span className="font-mono text-caption text-ink-muted">{record.student?.studentId ?? 'No student ID'}</span>
      </span>
    ),
  },
  {
    key: 'request',
    header: 'Request',
    render: (record) => (
      <span className="flex flex-col py-2">
        <CopyText value={record.requestId ?? record.id} label="request ID" className="font-mono text-caption text-ink-strong" />
        <span className="text-caption text-ink-muted">
          {record.termName || 'No term'} · {plural(record.totalHours ?? 0, 'extra hour')}
        </span>
      </span>
    ),
  },
  { key: 'amount', header: 'Amount', align: 'right', mono: true, width: '140px', render: (record) => formatMoney(record.totalAmount) },
  {
    key: 'option',
    header: 'Settlement option',
    width: '170px',
    render: (record) => (
      <span className="flex flex-col py-2">
        <span className="text-ink-strong">{labelOf(SETTLEMENT_OPTIONS, record.settlementOption) || 'None confirmed'}</span>
        {record.paymentMethod ? <span className="text-caption text-ink-muted">{labelOf(PAYMENT_METHODS, record.paymentMethod)}</span> : null}
        {record.installment ? <span className="text-caption text-ink-muted">{record.installment} installment</span> : null}
      </span>
    ),
  },
  {
    key: 'reference',
    header: 'Transaction or deferred-charge reference',
    mono: true,
    render: (record) => referenceOf(record) || <span className="font-sans font-normal text-ink-muted">None</span>,
  },
  { key: 'date', header: 'Date', width: '180px', render: (record) => formatDateTime(record.recordDate, 'Not recorded') },
  { key: 'status', header: 'Status', width: '190px', render: (record) => <StatusBadge status={record.settlementStatus} /> },
]

// The words on screen, one column per fact, for the CSV export (127).
const CSV_COLUMNS = [
  { header: 'Student name', value: (record) => record.student?.fullName ?? '' },
  { header: 'Student ID', value: (record) => record.student?.studentId ?? '' },
  { header: 'Request ID', value: (record) => record.requestId ?? record.id },
  { header: 'Term', value: (record) => record.termName ?? '' },
  { header: 'Extra hours', value: (record) => record.totalHours ?? '' },
  { header: 'Amount (EGP)', value: (record) => record.totalAmount ?? '' },
  { header: 'Settlement option', value: (record) => labelOf(SETTLEMENT_OPTIONS, record.settlementOption) },
  { header: 'Payment method', value: (record) => labelOf(PAYMENT_METHODS, record.paymentMethod) },
  { header: 'Installment', value: (record) => record.installment ?? '' },
  { header: 'Transaction reference', value: (record) => record.transactionReference ?? '' },
  { header: 'Deferred-charge reference', value: (record) => record.deferredChargeReference ?? '' },
  { header: 'Date', value: (record) => formatDateTime(record.recordDate, '') },
  { header: 'Status', value: (record) => statusLabel(record.settlementStatus) },
]

export default function FinancialRecordsPage() {
  const [pageSize, tableRef] = useTablePageSize()
  const [params, setParams] = useSearchParams()
  const demo = params.get('data') === 'demo'
  const navigate = useNavigate()
  const location = useLocation()
  const page = Math.max(1, Math.floor(Number(params.get('page')) || 1))
  const values = Object.fromEntries(FILTER_KEYS.filter((key) => params.get(key)).map((key) => [key, params.get(key)]))
  const range = { from: values.fromDate ?? '', to: values.toDate ?? '' }
  const rangeValid = isValidDateRange(range)

  // A start after the end is flagged inline by DateRangeFilter and not sent.
  const filters = rangeValid ? values : { ...values, fromDate: undefined, toDate: undefined }
  const query = useQuery({
    queryKey: ['financial-records', filters],
    queryFn: () => getFinancialRecords(filters),
    enabled: !demo,
    placeholderData: (previous) => previous,
    retry: false,
  })

  // Starts from the address bar, so two quick changes never undo each other.
  const setFilters = (changes) =>
    setParams(
      () => {
        const next = new URLSearchParams(window.location.search)
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        if (!('page' in changes)) next.delete('page')
        return next
      },
      { replace: true },
    )
  const clearAll = () => setParams(demo ? { data: 'demo' } : {}, { replace: true })
  const filtered = Object.keys(values).length > 0

  const records = demo ? getDemoFinancialRecords(values) : query.data?.records ?? []
  const total = demo ? records.length : query.data?.total ?? records.length
  const loading = !demo && query.isPending
  const error = demo ? null : query.error
  const exportDisabled = demo && !rangeValid ? 'Correct the date range first'
    : loading ? 'Records are still loading'
      : error ? "Records couldn't be loaded"
        : !demo && query.isFetching ? 'Records are updating' : undefined
  const pageCount = Math.max(1, Math.ceil(records.length / pageSize))
  const shownPage = Math.min(page, pageCount)
  const pageRows = records.slice((shownPage - 1) * pageSize, shownPage * pageSize)

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Financial records"
        meta={[demo ? 'Demo data · Fictional records' : null, demo || query.isSuccess ? plural(total, 'record') : null, 'Extra-hours payments, deferred charges and their reversals']}
        actions={
          <>
            <ReportDataToggle demo={demo} onChange={setParams} />
            <ExportCsvButton
              filename={demo ? 'demo-financial-records' : 'financial-records'}
              noun="record"
              columns={CSV_COLUMNS}
              rows={records}
              disabledReason={exportDisabled}
            />
          </>
        }
      />

      <FilterBar
        search={{
          value: values.search ?? '',
          onChange: (search) => setFilters({ search }),
          placeholder: 'Search student ID, request ID, record ID or reference',
        }}
        filters={[
          { key: 'settlementOption', label: 'Settlement option', options: SETTLEMENT_OPTIONS },
          { key: 'status', label: 'Status', options: STATUS_FILTER },
        ]}
        values={values}
        onChange={(key, value) => setFilters({ [key]: value })}
        onClear={clearAll}
        active={Boolean(range.from || range.to)}
      >
        <DateRangeFilter label="Date" value={range} onChange={({ from, to }) => setFilters({ fromDate: from, toDate: to })} />
      </FilterBar>

      <DataTable
        caption="Financial records, newest first"
        columns={COLUMNS}
        rows={pageRows}
        rowKey={(record) => record.id}
        loading={loading}
        error={error}
        errorTitle="Couldn't load financial records"
        onRetry={() => query.refetch()}
        page={shownPage}
        ref={tableRef}
        pageSize={pageSize}
        total={records.length}
        onPageChange={(next) => setFilters({ page: next > 1 ? String(next) : '' })}
        morph
        onRowClick={(record) => navigate(`/financial-records/${record.id}?${new URLSearchParams({ from: location.pathname + location.search })}`, { viewTransition: true })}
        rowLabel={(record) => `Open the record of ${record.student?.fullName ?? 'this student'}, ${formatMoney(record.totalAmount)}`}
        empty={
          demo && !rangeValid
            ? { title: 'Correct the record dates', description: 'The start date must be on or before the end date.' }
            : filtered
            ? {
                icon: 'search',
                title: 'No records match',
                description: 'Try another search or fewer filters.',
                action: (
                  <Button size="sm" onClick={clearAll}>
                    Clear all
                  </Button>
                ),
              }
            : {
                icon: 'receipt',
                title: 'No financial records yet',
                description: 'A record appears once a student pays, defers or tries a card payment for approved extra hours.',
              }
        }
      />
    </>
  )
}

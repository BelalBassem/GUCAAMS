import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import ReportDataToggle from '../../components/ReportDataToggle.jsx'
import { demoAdvisors, getDemoRequests } from '../../mocks/reportData.js'
import StatusBadge from '../../components/StatusBadge.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Select from '../../components/ui/Select.jsx'
import { getAdvisors } from '../../services/advisorService.js'
import { getExtraHoursRequests } from '../../services/extraHoursService.js'
import { formatDateTime, formatMoney } from '../../utils/formatters.js'
import { EXTRA_HOURS_DECISION, SETTLEMENT_OPTIONS, SETTLEMENT_STATUS, STATUS_META } from '../../utils/statuses.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

const FILTER_KEYS = ['search', 'status', 'advisorId', 'settlementOption', 'settlementStatus', 'cancellationStatus']
const DECISIONS = [EXTRA_HOURS_DECISION.PENDING, EXTRA_HOURS_DECISION.APPROVED, EXTRA_HOURS_DECISION.REJECTED]
const label = (value) => STATUS_META[value]?.label ?? value
const optionLabel = (value) => SETTLEMENT_OPTIONS.find((option) => option.value === value)?.label ?? value

function Settlement({ row }) {
  if (!row.settlementStatus) return <span className="text-ink-muted">{row.status === EXTRA_HOURS_DECISION.PENDING ? 'After approval' : 'Not applicable'}</span>
  return (
    <span className="flex flex-col items-start gap-1 py-1">
      <StatusBadge status={row.settlementStatus} />
      {row.settlementOption ? <span className="text-caption text-ink-muted">{optionLabel(row.settlementOption)}</span> : null}
    </span>
  )
}

// The Coordinator's extra-hours queue (84): search by student ID (85) and
// filter by requesting Advisor, Coordinator decision, settlement option and
// settlement status (86). Everything lives in the URL, so a refresh or the
// Back link from a request keeps it.
export default function ExtraHoursRequestsPage() {
  const [pageSize, tableRef, sizeReady] = useTablePageSize()
  const [params, setParams] = useSearchParams()
  const demo = params.get('data') === 'demo'
  const navigate = useNavigate()
  const location = useLocation()
  const page = Math.max(1, Math.floor(Number(params.get('page')) || 1))
  const filters = Object.fromEntries(FILTER_KEYS.filter((key) => params.get(key)).map((key) => [key, params.get(key)]))
  const query = useQuery({
    queryKey: ['extra-hours-requests', { ...filters, page, limit: pageSize }],
    queryFn: () => getExtraHoursRequests({ ...filters, page, limit: pageSize }),
    enabled: !demo && sizeReady,
    placeholderData: (previous) => previous,
    retry: false,
  })
  const advisors = useQuery({ queryKey: ['advisors'], queryFn: getAdvisors, enabled: !demo })
  const data = demo ? getDemoRequests('extra', filters, page, pageSize) : query.data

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
  const filtered = Object.keys(filters).length > 0

  const advisorOptions = (demo ? demoAdvisors : advisors.data ?? []).map((advisor) => ({ value: advisor.id, label: advisor.fullName }))
  for (const row of data?.requests ?? []) if (row.advisor && !advisorOptions.some((option) => option.value === row.advisor.id)) advisorOptions.push({ value: row.advisor.id, label: row.advisor.fullName })
  if (filters.advisorId && !advisorOptions.some((option) => option.value === filters.advisorId)) advisorOptions.push({ value: filters.advisorId, label: 'Selected Advisor' })

  const columns = [
    {
      key: 'student',
      header: 'Student',
      render: (row) => (
        <span className="flex flex-col py-1">
          <span className="font-medium text-ink-strong">{row.student?.fullName ?? 'Unavailable student'}</span>
          <span className="font-mono text-caption text-ink-muted">{row.student?.studentId}</span>
        </span>
      ),
    },
    { key: 'advisor', header: 'Requesting Advisor', render: (row) => row.advisor?.fullName ?? <span className="text-ink-muted">Unavailable Advisor</span> },
    {
      key: 'courses',
      header: 'Courses and hours',
      render: (row) => (
        <ul className="flex flex-col py-1">
          {row.courses.map((course) => (
            <li key={course.courseId} className="font-mono text-small">
              {course.code} · {course.hours} h
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: 'cost',
      header: 'Itemized cost',
      align: 'right',
      render: (row) => (
        <span className="flex flex-col items-end py-1">
          {row.courses.map((course) => (
            <span key={course.courseId} className="font-mono text-caption text-ink-muted">
              {course.code} · {course.hours} × {formatMoney(course.pricePerHour)}
              {course.repeated ? ' (repeated)' : ''} = {formatMoney(course.subtotal)}
            </span>
          ))}
          <span className="font-mono text-small font-medium text-ink-strong">{formatMoney(row.totalCost)}</span>
        </span>
      ),
    },
    {
      key: 'status', header: 'Decision', render: (row) => (
        <span className="flex flex-col items-start gap-1">
          {row.cancellation?.status === 'PENDING' ? (
            <>
              <Badge tone="warning" className="h-auto whitespace-normal py-1 font-semibold">
                <Icon name="alert-circle" size={16} className="shrink-0" />
                Cancellation needs review
              </Badge>
              <span className="text-caption text-ink-muted">Requested {formatDateTime(row.cancellation.requestedAt, '—')}</span>
            </>
          ) : row.cancellation?.status ? (
            <span className="text-caption">Cancellation {label(row.cancellation.status).toLowerCase()}</span>
          ) : null}
          <StatusBadge status={row.status} />
          {row.financialReviewAttempts?.length ? <span className="text-caption">Card payment needs financial review</span> : null}
        </span>
      ),
    },
    { key: 'settlement', header: 'Settlement', render: (row) => <Settlement row={row} /> },
    { key: 'submittedAt', header: 'Submitted', mono: true, render: (row) => formatDateTime(row.submittedAt, '—') },
  ]

  const total = data?.total
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Students', to: '/students' }, { label: 'Extra-hours requests' }]}
        title="Extra-hours requests"
        actions={<ReportDataToggle demo={demo} onChange={setParams} />}
        meta={[demo ? 'Demo data · Fictional requests' : null, total != null ? `${total} ${total === 1 ? 'request' : 'requests'}` : null, 'Approval reserves the quoted hours. Payment activates course-specific funding.']}
      />
      <FilterBar
        search={{ value: filters.search ?? '', onChange: (search) => setFilters({ search }), placeholder: 'Search by student ID' }}
        filters={[
          { key: 'status', label: 'Decision', options: DECISIONS.map((value) => ({ value, label: label(value) })) },
          { key: 'settlementOption', label: 'Settlement option', options: SETTLEMENT_OPTIONS },
          { key: 'settlementStatus', label: 'Settlement status', options: Object.values(SETTLEMENT_STATUS).map((value) => ({ value, label: label(value) })) },
          { key: 'cancellationStatus', label: 'Cancellation status', options: DECISIONS.map((value) => ({ value, label: label(value) })) },
        ]}
        values={filters}
        onChange={(key, value) => setFilters({ [key]: value })}
        onClear={clearAll}
        active={Boolean(filters.advisorId)}
        moreActive={Boolean(filters.advisorId)}
        more={
          <>
          <Field label="Requesting Advisor" className="min-w-56">
            {(props) => (
              <Select
                {...props}
                value={filters.advisorId ?? ''}
                placeholder={!demo && advisors.isPending ? 'Loading Advisors' : 'Any Advisor'}
                options={advisorOptions}
                onChange={(event) => setFilters({ advisorId: event.target.value })}
              />
            )}
          </Field>
          {!demo && advisors.error ? (
            <span className="text-small text-crimson-ink">
              The Advisor list is unavailable.{' '}
              <Button size="sm" variant="ghost" onClick={() => advisors.refetch()}>
                Retry
              </Button>
            </span>
          ) : null}
          </>
        }
      />
      <DataTable
        caption="Extra-hours requests, pending cancellations first"
        columns={columns}
        rows={data?.requests ?? []}
        rowKey={(row) => row.id}
        loading={!demo && query.isPending}
        error={demo ? null : query.error}
        onRetry={() => query.refetch()}
        empty={{
          icon: 'clock',
          title: filtered ? 'No matching requests' : 'No extra-hours requests yet',
          description: filtered ? 'Change or clear the search and filters to see more requests.' : 'Requests appear here when an Advisor asks for extra hours from the Schedule Builder.',
          action: filtered ? (
            <Button size="sm" icon="x" onClick={clearAll}>
              Clear all
            </Button>
          ) : page > 1 ? (
            <Button size="sm" onClick={() => setFilters({ page: '' })}>
              First page
            </Button>
          ) : null,
        }}
        page={data?.page ?? page}
        ref={tableRef}
        pageSize={data?.limit ?? pageSize}
        total={data?.total ?? 0}
        onPageChange={(next) => setFilters({ page: String(next) })}
        morph
        onRowClick={demo ? undefined : (row) => navigate(`/extra-hours-requests/${row.id}?${new URLSearchParams({ from: location.pathname + location.search })}`, { viewTransition: true })}
        rowLabel={(row) => `Open ${row.student?.fullName}'s extra-hours request`}
      />
    </>
  )
}

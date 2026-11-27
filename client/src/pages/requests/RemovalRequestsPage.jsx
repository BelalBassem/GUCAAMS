import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import PageHeader from '../../components/PageHeader.jsx'
import ReportDataToggle from '../../components/ReportDataToggle.jsx'
import { demoAdvisors, getDemoRequests } from '../../mocks/reportData.js'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import DateRangeFilter from '../../components/DateRangeFilter.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Select from '../../components/ui/Select.jsx'
import Field from '../../components/ui/Field.jsx'
import Button from '../../components/ui/Button.jsx'
import { getRemovalRequests } from '../../services/mandatoryRemovalService.js'
import { getAdvisors } from '../../services/advisorService.js'
import { REQUEST_STATUS } from '../../utils/statuses.js'
import { formatDateTime } from '../../utils/formatters.js'
import { isValidDateRange } from '../../utils/dateRange.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

export default function RemovalRequestsPage() {
  const [pageSize, tableRef, sizeReady] = useTablePageSize()
  const [params, setParams] = useSearchParams()
  const demo = params.get('data') === 'demo'
  const navigate = useNavigate()
  const location = useLocation()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const range = { from: params.get('fromDate') ?? '', to: params.get('toDate') ?? '' }
  const filters = Object.fromEntries(
    ['search', 'status', 'advisorId', 'fromDate', 'toDate'].filter((key) => params.get(key)).map((key) => [key, params.get(key)]),
  )
  const query = useQuery({
    queryKey: ['removal-requests', { ...filters, page, limit: pageSize }],
    queryFn: () => getRemovalRequests({ ...filters, page, limit: pageSize }),
    enabled: !demo && sizeReady && isValidDateRange(range),
    retry: false,
  })
  const advisors = useQuery({ queryKey: ['advisors'], queryFn: getAdvisors, enabled: !demo })
  const data = demo ? getDemoRequests('removal', filters, page, pageSize) : query.data
  const setFilters = (changes) => {
    // Read the current URL so rapid changes retain filters set before React rerenders.
    const next = new URLSearchParams(window.location.search)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (!('page' in changes)) next.delete('page')
    setParams(next)
  }
  const advisorOptions = new Map((demo ? demoAdvisors : advisors.data ?? []).map((advisor) => [advisor.id, { value: advisor.id, label: advisor.fullName }]))
  for (const row of data?.requests ?? []) if (row.advisor) advisorOptions.set(row.advisor.id, { value: row.advisor.id, label: row.advisor.fullName })
  if (filters.advisorId && !advisorOptions.has(filters.advisorId))
    advisorOptions.set(filters.advisorId, { value: filters.advisorId, label: 'Selected Advisor' })
  const columns = [
    {
      key: 'student',
      header: 'Student',
      render: (row) => (
        <span className="flex flex-col py-2">
          <strong className="font-medium">{row.student?.fullName ?? 'Unavailable student'}</strong>
          <span className="font-mono text-caption text-ink-muted">{row.student?.studentId}</span>
        </span>
      ),
    },
    {
      key: 'course',
      header: 'Course',
      render: (row) => (
        <span className="flex flex-col py-2">
          <span className="font-mono text-small">{row.course?.code}</span>
          <span className="text-caption text-ink-muted">{row.course?.name}</span>
        </span>
      ),
    },
    { key: 'advisor', header: 'Requesting Advisor', render: (row) => row.advisor?.fullName ?? 'Unavailable Advisor' },
    { key: 'academicTerm', header: 'Term', render: (row) => row.academicTerm?.name ?? 'Unavailable term' },
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'submittedAt', header: 'Submitted', render: (row) => formatDateTime(row.submittedAt) },
  ]
  return (
    <>
      <PageHeader
        title="Mandatory-course term exemptions"
        breadcrumbs={[{ label: 'Students', to: '/students' }, { label: 'Term exemption requests' }]}
        actions={<ReportDataToggle demo={demo} onChange={setParams} />}
        meta={[demo ? 'Demo data · Fictional requests' : null, 'Approval exempts scheduling for the requested term only. The course remains mandatory to complete.']}
      />
      <FilterBar
        search={{ value: filters.search ?? '', onChange: (search) => setFilters({ search }), placeholder: 'Search student ID, course code or Advisor' }}
        filters={[
          {
            key: 'status',
            label: 'Status',
            options: Object.values(REQUEST_STATUS)
              .filter((status) => status !== REQUEST_STATUS.WITHDRAWN)
              .map((status) => ({ value: status, label: status[0] + status.slice(1).toLowerCase() })),
          },
        ]}
        values={filters}
        onChange={(key, value) => setFilters({ [key]: value })}
        onClear={() => setParams(demo ? { data: 'demo' } : {})}
        active={Boolean(filters.advisorId || range.from || range.to)}
        moreActive={Number(Boolean(filters.advisorId)) + Number(Boolean(range.from || range.to))}
        more={
          <>
            <Field label="Advisor" className="min-w-48">
              {(props) => (
                <Select
                  {...props}
                  value={filters.advisorId ?? ''}
                  placeholder="Any Advisor"
                  options={[...advisorOptions.values()]}
                  onChange={(event) => setFilters({ advisorId: event.target.value })}
                />
              )}
            </Field>
            <DateRangeFilter label="Submitted" value={range} onChange={(value) => setFilters({ fromDate: value.from, toDate: value.to })} />
            {!demo && advisors.error ? (
              <span className="text-small text-crimson-ink">
                Advisor list unavailable.{' '}
                <Button size="sm" variant="ghost" onClick={advisors.refetch}>
                  Retry
                </Button>
              </span>
            ) : null}
          </>
        }
      />
      <DataTable
        columns={columns}
        rows={isValidDateRange(range) ? (data?.requests ?? []) : []}
        loading={!demo && query.isPending && isValidDateRange(range)}
        error={demo ? null : query.error}
        onRetry={query.refetch}
        caption="Mandatory-course term exemption requests"
        empty={{
          title: isValidDateRange(range) ? 'No matching requests' : 'Correct the submission dates',
          description: 'Adjust or clear the filters to see more requests.',
          action: page > 1 ? <Button onClick={() => setFilters({ page: '1' })}>First page</Button> : null,
        }}
        page={data?.page ?? page}
        ref={tableRef}
        pageSize={data?.limit ?? pageSize}
        total={data?.total ?? 0}
        onPageChange={(next) => setFilters({ page: String(next) })}
        morph
        onRowClick={demo ? undefined : (row) => navigate(`/mandatory-removal-requests/${row.id}?${new URLSearchParams({ from: location.pathname + location.search })}`, { viewTransition: true })}
        rowLabel={(row) => `Open ${row.student?.fullName}'s ${row.course?.code} request`}
      />
    </>
  )
}

import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import DateRangeFilter from '../../components/DateRangeFilter.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import ReportDataToggle from '../../components/ReportDataToggle.jsx'
import { demoAdvisors, getDemoRequests } from '../../mocks/reportData.js'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getAdvisors } from '../../services/advisorService.js'
import { getSlotChangeRequests } from '../../services/slotChangeService.js'
import { isValidDateRange } from '../../utils/dateRange.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { SLOT_CHANGE_STATUS, STATUS_META } from '../../utils/statuses.js'
import { SESSION_TYPE_LABELS } from '../../utils/timetable.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

const FILTER_KEYS = ['search', 'status', 'courseId', 'advisorId', 'fromDate', 'toDate']

// Advising students' slot-change requests for staff (43-46): an Advisor sees
// their assigned students' requests, a Coordinator every request. Search,
// filters and the page live in the URL, so a refresh or the Back link from a
// request keeps them.
export default function SlotChangeRequestsPage() {
  const [pageSize, tableRef, sizeReady] = useTablePageSize()
  const { user } = useAuth()
  const coordinator = user?.role === ROLES.COORDINATOR
  const [params, setParams] = useSearchParams()
  const demo = params.get('data') === 'demo'
  const navigate = useNavigate()
  const location = useLocation()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const range = { from: params.get('fromDate') ?? '', to: params.get('toDate') ?? '' }
  const filters = Object.fromEntries(FILTER_KEYS.filter((key) => params.get(key)).map((key) => [key, params.get(key)]))
  const validRange = isValidDateRange(range)

  const query = useQuery({
    queryKey: ['slot-change-requests', 'staff', { ...filters, page, limit: pageSize }],
    queryFn: () => getSlotChangeRequests({ ...filters, page, limit: pageSize }),
    enabled: !demo && sizeReady && validRange,
    placeholderData: (previous) => previous,
  })
  const advisors = useQuery({ queryKey: ['advisors'], queryFn: getAdvisors, enabled: !demo && coordinator })
  const data = demo ? getDemoRequests('slot', filters, page, pageSize) : query.data

  // Starts from the address bar rather than the last render, so two quick
  // changes in a row never bring back a filter the first one removed.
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

  const courseOptions = (data?.courses ?? []).map((course) => ({ value: course.id, label: course.code }))
  if (filters.courseId && !courseOptions.some((option) => option.value === filters.courseId)) courseOptions.push({ value: filters.courseId, label: 'Selected course' })
  const advisorOptions = (demo ? demoAdvisors : advisors.data ?? []).map((advisor) => ({ value: advisor.id, label: advisor.fullName }))
  if (filters.advisorId && !advisorOptions.some((option) => option.value === filters.advisorId)) advisorOptions.push({ value: filters.advisorId, label: 'Selected Advisor' })
  const moreActive = Boolean(filters.advisorId || range.from || range.to)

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
    {
      key: 'course',
      header: 'Course',
      render: (row) => (
        <span className="flex flex-col py-1">
          <span className="font-mono text-small text-ink-strong">{row.course.code}</span>
          <span className="text-caption text-ink-muted">{row.course.name}</span>
        </span>
      ),
    },
    { key: 'component', header: 'Component', render: (row) => SESSION_TYPE_LABELS[row.componentType] ?? row.componentType },
    ...(coordinator ? [{ key: 'advisor', header: 'Advisor', render: (row) => row.advisor?.fullName ?? <span className="text-ink-muted">Not assigned</span> }] : []),
    { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
    { key: 'submittedAt', header: 'Submitted', mono: true, render: (row) => formatDateTime(row.submittedAt, '—') },
  ]

  const total = data?.total
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: coordinator ? 'Students' : 'Advising Students', to: coordinator ? '/students' : '/advising-students' }, { label: 'Slot-change requests' }]}
        title="Slot-change requests"
        actions={<ReportDataToggle demo={demo} onChange={setParams} />}
        meta={[demo ? 'Demo data · Fictional requests' : null, coordinator ? 'Every advising student' : 'Your assigned advising students', total != null ? `${total} ${total === 1 ? 'request' : 'requests'}` : null]}
      />
      <FilterBar
        search={{ value: filters.search ?? '', onChange: (search) => setFilters({ search }), placeholder: 'Search student ID, name or course code' }}
        filters={[
          { key: 'status', label: 'Status', options: Object.values(SLOT_CHANGE_STATUS).map((status) => ({ value: status, label: STATUS_META[status]?.label ?? status })) },
          { key: 'courseId', label: 'Course', options: courseOptions },
        ]}
        values={filters}
        onChange={(key, value) => setFilters({ [key]: value })}
        onClear={() => setParams(demo ? { data: 'demo' } : {}, { replace: true })}
        active={moreActive}
        moreActive={Number(Boolean(filters.advisorId)) + Number(Boolean(range.from || range.to))}
        more={
          <>
            {coordinator ? (
              <Field label="Advisor" className="min-w-48">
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
            ) : null}
            <DateRangeFilter label="Submitted" value={range} onChange={(value) => setFilters({ fromDate: value.from, toDate: value.to })} />
            {coordinator && !demo && advisors.error ? (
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
        caption="Advising students' slot-change requests, newest first"
        columns={columns}
        rows={validRange ? (data?.requests ?? []) : []}
        rowKey={(row) => row.id}
        loading={!demo && query.isPending && validRange}
        error={demo ? null : query.error}
        onRetry={() => query.refetch()}
        empty={{
          icon: 'inbox',
          title: !validRange ? 'Correct the submission dates' : Object.keys(filters).length ? 'No matching requests' : 'No slot-change requests yet',
          description: !validRange
            ? 'The start date must be on or before the end date.'
            : Object.keys(filters).length
              ? 'Change or clear the search and filters to see more requests.'
              : coordinator
                ? 'Requests appear here when advising students ask to change a slot of their review-ready schedule.'
                : 'Requests from your assigned advising students appear here.',
          action: Object.keys(filters).length ? (
            <Button size="sm" icon="x" onClick={() => setParams(demo ? { data: 'demo' } : {}, { replace: true })}>
              Clear all
            </Button>
          ) : null,
        }}
        page={data?.page ?? page}
        ref={tableRef}
        pageSize={data?.limit ?? pageSize}
        total={data?.total ?? 0}
        onPageChange={(next) => setFilters({ page: String(next) })}
        morph
        onRowClick={demo ? undefined : (row) => navigate(`/slot-change-requests/${row.id}?${new URLSearchParams({ from: location.pathname + location.search })}`, { viewTransition: true })}
        rowLabel={(row) => `Open ${row.student?.fullName ?? 'the student'}'s ${row.course.code} ${(SESSION_TYPE_LABELS[row.componentType] ?? '').toLowerCase()} request`}
      />
    </>
  )
}

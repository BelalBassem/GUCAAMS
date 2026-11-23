import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import DateRangeFilter from '../../components/DateRangeFilter.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ExportCsvButton from '../../components/ExportCsvButton.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getScheduleActivity } from '../../services/activityService.js'
import { inDateRange, isValidDateRange } from '../../utils/dateRange.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLE_LABELS, ROLES } from '../../utils/roles.js'
import { SCHEDULE_ACTIONS, scheduleActionLabel } from '../../utils/statuses.js'

const FILTER_KEYS = ['search', 'action', 'activityFrom', 'activityTo']
const COLUMNS = [
  { key: 'studentId', header: 'Student ID', mono: true, value: (entry) => entry.student?.studentId ?? 'Unavailable', copy: 'student ID', copyValue: (entry) => entry.student?.studentId },
  { key: 'action', header: 'Action', value: (entry) => scheduleActionLabel(entry.action) ?? 'Unavailable' },
  { key: 'version', header: 'Schedule version', mono: true, value: (entry) => entry.version ?? 'Unavailable' },
  { key: 'staffName', header: 'Staff name', value: (entry) => entry.staff?.fullName ?? 'Unavailable' },
  { key: 'staffEmail', header: 'GUC email', value: (entry) => entry.staff?.email ?? 'Unavailable' },
  { key: 'staffRole', header: 'Role', value: (entry) => ROLE_LABELS[entry.staff?.role] ?? entry.staff?.role ?? 'Unavailable' },
  { key: 'at', header: 'Date and time', value: (entry) => formatDateTime(entry.at, 'Unavailable') },
  { key: 'reason', header: 'Reopening reason', value: (entry) => entry.reason ?? '—' },
]
const TABLE_COLUMNS = COLUMNS.map(({ value, ...column }) => ({ ...column, render: value }))

export function ScheduleActivityHistory({ studentId, studentLabel }) {
  const { user } = useAuth()
  const permitted = [ROLES.COORDINATOR, ROLES.ADMINISTRATOR].includes(user?.role)
  const [params, setParams] = useSearchParams()
  const search = params.get('search') ?? ''
  const action = params.get('action') ?? ''
  const range = { from: params.get('activityFrom') ?? '', to: params.get('activityTo') ?? '' }
  const validRange = isValidDateRange(range)
  const needle = search.trim().toLowerCase()
  const query = useQuery({
    queryKey: ['schedule-activity', user?.id, user?.role, studentId ?? null],
    queryFn: () => getScheduleActivity({ studentId }),
    enabled: permitted,
    retry: false,
  })

  if (!permitted) return <EmptyState icon="lock" title="Schedule activity history is unavailable for your role" />

  const rows = validRange && query.isSuccess ? query.data.filter((entry) => (
    (!studentId || entry.student.id === String(studentId))
    && (!action || entry.action === action)
    && inDateRange(entry.at, range)
    && (!needle || [entry.student?.studentId, entry.staff?.fullName, entry.staff?.email].some((value) => String(value ?? '').toLowerCase().includes(needle)))
  )).sort((left, right) => new Date(right.at) - new Date(left.at)) : []

  function updateFilters(changes) {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      return next
    }, { replace: true })
  }

  const exportButton = (
    <ExportCsvButton
      filename={studentLabel ? `schedule-activity-${studentLabel}` : 'schedule-activity'}
      columns={COLUMNS}
      rows={rows}
      noun="entry"
      disabledReason={query.isPending ? 'Activity is loading' : query.error ? 'Activity could not be loaded' : !validRange ? 'Correct the date range first' : undefined}
    />
  )

  return (
    <>
      {studentId ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-section font-semibold text-ink-strong">Schedule activity history</h2>
          {exportButton}
        </div>
      ) : <PageHeader title="Schedule activity history" back={{ label: 'Students', to: '/students' }} actions={exportButton} />}
      <FilterBar
        search={{ value: search, onChange: (value) => updateFilters({ search: value }), placeholder: 'Search student ID, staff name or GUC email' }}
        filters={[{ key: 'action', label: 'Action type', options: SCHEDULE_ACTIONS }]}
        values={{ action }}
        onChange={(key, value) => updateFilters({ [key]: value })}
        onClear={() => updateFilters(Object.fromEntries(FILTER_KEYS.map((key) => [key, ''])))}
        active={Boolean(range.from || range.to)}
      >
        <DateRangeFilter label="Activity date" value={range} onChange={({ from, to }) => updateFilters({ activityFrom: from, activityTo: to })} />
      </FilterBar>
      <DataTable
        caption="Schedule activity history"
        columns={TABLE_COLUMNS}
        rows={rows}
        rowKey={(entry) => entry.id}
        loading={query.isPending}
        error={query.error}
        onRetry={query.refetch}
        errorTitle="Couldn't load schedule activity"
        empty={{ title: validRange ? 'No matching activity' : 'Correct the activity dates', description: validRange ? 'Activity appears here when it matches the selected search and filters.' : 'The start date must be on or before the end date.' }}
      />
    </>
  )
}

export default function ActivityHistoryPage() {
  return <ScheduleActivityHistory />
}

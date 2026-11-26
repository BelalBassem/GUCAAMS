import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WorkflowBadges from '../../components/WorkflowBadges.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Button from '../../components/ui/Button.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getAdvisingFilterOptions, getAdvisingStudents } from '../../services/studentService.js'
import { formatDateTime, formatRelative, plural } from '../../utils/formatters.js'
import { ACADEMIC_STANDING, ADVISING_REASONS, NO_ADVISING_REASON, statusOptions } from '../../utils/statuses.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

const REASON_META = new Map(ADVISING_REASONS.map((reason) => [reason.value, reason]))

const EMPTY_ROWS = []
// The server's value for "no assigned advisor" (?advisorId=none).
const NONE = 'none'
const FILTER_KEYS = ['advisingReason', 'scheduleStatus', 'advisorId', 'majorId', 'academicStanding', 'pendingRequestType']
const SORT_KEYS = ['fullName', 'studentId', 'updatedAt']
const SORT_LABELS = { fullName: 'student name', studentId: 'student ID', updatedAt: 'last update' }

// Short reason names in the list; the full wording is in the tooltip and the
// overview tab. Two are named, the rest counted, so rows stay one line.
function AdvisingReasons({ values, meta }) {
  if (!values.length) return <span className="text-ink-muted">No current reason</span>
  const full = values.map((value) => meta(value).label).join('; ')
  const named = values.slice(0, 2).map((value) => meta(value).shortLabel ?? meta(value).label)
  return (
    <span title={full}>
      {named.join(', ')}
      {values.length > 2 ? <span className="text-ink-muted"> +{values.length - 2} more</span> : null}
      <span className="sr-only">. Full reasons: {full}</span>
    </span>
  )
}

// Requirements 50-53: all advising students, not only this advisor's students.
// The whole list is read once (studentService.getAdvisingStudents) and
// searched, filtered, sorted and paged here, in the browser. The advisor,
// major and pending-request filters offer what the server lists (req 52).
// Schedule status matches the frontend's Not Started advising state.
export default function AdvisingStudentsPage() {
  const query = useQuery({ queryKey: ['advising-students'], queryFn: getAdvisingStudents })
  const options = useQuery({ queryKey: ['advising-students', 'filter-options'], queryFn: getAdvisingFilterOptions })
  const students = query.data ?? null
  const loading = query.isPending
  const error = query.error
  const onRetry = query.refetch
  const advisorOptions = options.data?.advisors
  const majorOptions = options.data?.majors ?? EMPTY_ROWS
  const standingOptions = options.data?.academicStandings?.length ? options.data.academicStandings : statusOptions(ACADEMIC_STANDING)
  const scheduleStatusOptions = options.data?.scheduleStatuses ?? EMPTY_ROWS
  const pendingRequestOptions = options.data?.pendingRequestTypes ?? EMPTY_ROWS
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const records = students ?? EMPTY_ROWS
  const connected = students !== null
  const search = params.get('q') ?? ''
  const values = Object.fromEntries(FILTER_KEYS.map((key) => [key, params.get(key) ?? '']))
  const sort = {
    key: SORT_KEYS.includes(params.get('sort')) ? params.get('sort') : 'updatedAt',
    direction: ['asc', 'desc'].includes(params.get('direction')) ? params.get('direction') : 'desc',
  }
  const [pageSize, tableRef] = useTablePageSize()
  const filtered = Boolean(search || Object.values(values).some(Boolean))
  const myStudents = Boolean(user?.id && values.advisorId === String(user.id))
  const updateParams = (patch) => setParams((current) => {
    const next = new URLSearchParams(current)
    for (const [key, value] of Object.entries(patch)) {
      if (value === '' || value == null) next.delete(key)
      else next.set(key, String(value))
    }
    if (!Object.hasOwn(patch, 'page')) next.delete('page')
    return next
  }, { replace: true })
  const clearFilters = () => updateParams(Object.fromEntries(['q', ...FILTER_KEYS].map((key) => [key, ''])))

  const advisorMap = new Map((advisorOptions ?? records.filter((row) => row.assignedAdvisor).map((row) => ({
    value: row.assignedAdvisor.id, label: row.assignedAdvisor.fullName,
  }))).map((option) => [String(option.value), option]))
  if (user?.id) advisorMap.set(String(user.id), { value: user.id, label: `${user.fullName} (me)` })
  const advisors = [...advisorMap.values()].sort((a, b) => a.label.localeCompare(b.label))
  const requests = new Map(pendingRequestOptions.map((option) => [String(option.value), option]))
  // Reasons are grouped (academic performance, study plan, major and admission);
  // a reason the frontend does not know yet falls under "Other".
  const reasons = new Map((options.data?.advisingReasons?.length ? options.data.advisingReasons : ADVISING_REASONS).map((option) => [option.value, { ...REASON_META.get(option.value), ...option }]))
  for (const row of records) for (const reason of row.advisingReasons ?? []) {
    if (!reasons.has(reason)) reasons.set(reason, { value: reason, label: reason })
  }
  const reasonMeta = (value) => reasons.get(value) ?? { value, label: value }
  const reasonOptions = [...reasons.values(), { value: NO_ADVISING_REASON, label: 'No current reason', shortLabel: 'No current reason' }].map((option) => ({
    value: option.value,
    shortLabel: option.shortLabel ?? option.label,
    group: option.value === NO_ADVISING_REASON ? 'None' : option.group ?? 'Other',
    label: `${option.label} (${records.filter((row) => option.value === NO_ADVISING_REASON ? !row.advisingReasons?.length : row.advisingReasons?.includes(option.value)).length})`,
  }))
  const coveredCount = records.filter((row) => !row.advisingReasons?.length || row.advisingReasons.some((reason) => reasons.has(reason))).length
  // Dynamic request categories come from integration, rather than inventing
  // private status constants in this page.
  for (const row of records) {
    for (const value of row.pendingRequestTypes ?? []) {
      if (!requests.has(String(value))) requests.set(String(value), { value, label: value })
    }
  }
  // The first two sit in the bar beside "My assigned students"; the rest are under Filters.
  const filters = [
    { key: 'advisingReason', label: 'Advising reason', options: reasonOptions },
    { key: 'scheduleStatus', label: 'Schedule status', options: scheduleStatusOptions },
    { key: 'advisorId', label: 'Advisor', options: [{ value: NONE, label: 'Not assigned' }, ...advisors] },
    { key: 'majorId', label: 'Major', options: majorOptions },
    { key: 'academicStanding', label: 'Academic standing', options: standingOptions },
    { key: 'pendingRequestType', label: 'Pending request', options: [...requests.values()] },
  ].map((filter) => {
    const selected = values[filter.key]
    return selected && !filter.options.some((option) => String(option.value) === selected)
      ? { ...filter, options: [...filter.options, { value: selected, label: 'Previously selected option' }] }
      : filter
  })
  const needle = search.trim().toLowerCase()
  const matching = records.filter((row) => {
    if (needle && ![row.fullName, row.email, row.studentId].some((value) => String(value ?? '').toLowerCase().includes(needle))) return false
    if (values.advisorId && (values.advisorId === NONE ? Boolean(row.assignedAdvisor) : String(row.assignedAdvisor?.id ?? '') !== values.advisorId)) return false
    if (values.majorId && String(row.majorId ?? '') !== values.majorId) return false
    if (values.academicStanding && row.academicStanding !== values.academicStanding) return false
    // Match the same advising state shown in the Workflow status column.
    if (values.scheduleStatus && !row.workflowStatuses.includes(values.scheduleStatus)) return false
    if (values.advisingReason && (values.advisingReason === NO_ADVISING_REASON ? Boolean(row.advisingReasons?.length) : !(row.advisingReasons ?? []).includes(values.advisingReason))) return false
    if (values.pendingRequestType && !(row.pendingRequestTypes ?? []).includes(values.pendingRequestType)) return false
    return true
  }).sort((a, b) => {
    const comparison = sort.key === 'updatedAt'
      ? (Date.parse(a.updatedAt) || 0) - (Date.parse(b.updatedAt) || 0)
      : String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''), 'en', { numeric: true })
    return comparison * (sort.direction === 'asc' ? 1 : -1) || String(a.id).localeCompare(String(b.id))
  })
  const requestedPage = Number(params.get('page'))
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize))
  const page = Math.min(pageCount, Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1)
  const rows = matching.slice((page - 1) * pageSize, page * pageSize)
  const columns = [
    { key: 'fullName', header: 'Student', sortable: true, render: (row) => <span className="flex items-center gap-3 py-2"><Avatar name={row.fullName} /><span className="flex min-w-0 max-w-44 flex-col"><span className="truncate font-medium text-ink-strong" title={row.fullName}>{row.fullName}</span><span className="truncate text-caption text-ink-muted" title={row.email}>{row.email}</span></span></span> },
    { key: 'studentId', header: 'ID', mono: true, sortable: true, hideBelow: 'md', copy: 'student ID' },
    { key: 'major', header: 'Major', hideBelow: '2xl' },
    { key: 'currentSemester', header: 'Sem', mono: true, hideBelow: '2xl' },
    { key: 'academicStanding', header: 'Academic standing', hideBelow: '2xl', render: (row) => row.academicStanding ? <StatusBadge status={row.academicStanding} /> : 'Not available' },
    { key: 'advisor', header: 'Assigned advisor', hideBelow: '2xl', render: (row) => row.assignedAdvisor?.fullName ?? 'Not assigned' },
    { key: 'advisingReasons', header: 'Advising reason', render: (row) => <AdvisingReasons values={row.advisingReasons ?? []} meta={reasonMeta} /> },
    { key: 'workflowStatus', header: 'Workflow status', render: (row) => <WorkflowBadges values={row.workflowStatuses} limit={1} /> },
    { key: 'blockingStep', header: 'Blocking step', hideBelow: 'xl', render: (row) => <WorkflowBadges values={row.blockingSteps} empty="None" limit={1} /> },
    { key: 'updatedAt', header: 'Last update', sortable: true, hideBelow: '2xl', render: (row) => row.updatedAt ? <time dateTime={row.updatedAt} title={formatDateTime(row.updatedAt)}>{formatRelative(row.updatedAt)}</time> : 'Not available' },
  ]

  return (
    <>
      <PageHeader title="Advising Students" breadcrumbs={[{ label: 'Advising Students' }]} meta={['View all advising students, including those assigned to other advisors.', connected && !loading && !error ? plural(records.length, 'student') : null]} />
      {!connected && !loading && !error ? <Alert title="Student records are not available yet.">Advising students will appear here when records are available.</Alert> : null}
      <FilterBar
        search={{ value: search, onChange: (value) => updateParams({ q: value }), placeholder: 'Search by name, email or ID' }}
        filters={filters} values={values} onChange={(key, value) => updateParams({ [key]: value })} onClear={clearFilters}
      >
        <Checkbox checked={myStudents} disabled={!user?.id} onChange={(event) => updateParams({ advisorId: event.target.checked ? user.id : '' })}>My assigned students</Checkbox>
      </FilterBar>
      {connected && !loading && !error ? <p className="mb-4 text-small text-ink-muted">Reason filters cover {coveredCount} of {records.length} students. Students can have multiple reasons, so reason counts overlap. Counts use the full directory.</p> : null}
      <DataTable
        columns={columns} rows={rows} loading={loading} error={error} onRetry={onRetry} errorTitle="Couldn't load advising students"
        caption="Advising students, assigned advisors and scheduling workflow status"
        sort={sort} onSortChange={(next) => updateParams({ sort: next.key, direction: next.direction })}
        page={page} ref={tableRef} pageSize={pageSize} total={matching.length}
        onPageChange={(value) => updateParams({ page: value })}
        morph
        onRowClick={(row) => navigate(`/students/${encodeURIComponent(row.id)}/overview`, { viewTransition: true, state: { from: `${location.pathname}${location.search}`, preview: { fullName: row.fullName } } })}
        rowLabel={(row) => `Open advising details for ${row.fullName}, ${row.studentId}`}
        toolbar={<><span aria-live="polite">{loading ? 'Loading advising students' : error ? 'Advising students could not be loaded' : connected ? `${plural(matching.length, 'student')}${filtered ? ' matching your filters' : ''}` : 'Advising student directory'}</span><span>Sorted by {SORT_LABELS[sort.key]}, {sort.key === 'updatedAt' ? (sort.direction === 'desc' ? 'newest first' : 'oldest first') : sort.direction === 'asc' ? 'ascending' : 'descending'}</span></>}
        empty={{
          title: !connected ? 'Waiting for student records' : filtered ? 'No advising students match your search' : 'No advising students to show',
          description: !connected ? 'Advising student records have not been loaded.' : filtered ? 'Try another search or clear your filters to view all advising students.' : 'Students will appear here when advising records are available.',
          action: filtered ? <Button icon="x" onClick={clearFilters}>Clear filters</Button> : undefined,
        }}
      />
    </>
  )
}

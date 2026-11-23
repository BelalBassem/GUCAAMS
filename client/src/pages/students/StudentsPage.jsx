import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WorkflowBadges from '../../components/WorkflowBadges.jsx'
import { workflowText } from '../../utils/workflow.js'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { formatDateTime, formatRelative, plural } from '../../utils/formatters.js'
import { getStudents } from '../../services/studentService.js'
import { STUDENT_TYPES, STUDENT_TYPE_LABELS } from '../../utils/roles.js'
import { ACCOUNT_STATUS, ACADEMIC_STANDING, SEMESTERS, statusLabel, statusOptions } from '../../utils/statuses.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

const BREADCRUMBS = [{ label: 'Students' }]
const FILTER_KEYS = ['studentType', 'advisorId', 'major', 'currentSemester', 'academicStanding', 'workflowStatus', 'blockingStep', 'accountStatus']
const SORT_KEYS = ['fullName', 'studentId', 'currentSemester', 'updatedAt']
const EMPTY_ROWS = []
const NONE = '__none__'
const SORT_LABELS = { fullName: 'student name', studentId: 'student ID', currentSemester: 'semester', updatedAt: 'last update' }

// All students for coordinators and administrators (reqs 6-9). The whole list
// is read once (studentService.getStudents) and searched, filtered, sorted and
// paged here, in the browser. A student row: see studentService.js.
export default function StudentsPage() {
  const query = useQuery({ queryKey: ['students'], queryFn: getStudents })
  const students = query.data ?? null
  const loading = query.isPending
  const error = query.error
  const onRetry = query.refetch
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
  const advisors = [...new Map(records.filter((row) => row.assignedAdvisor).map((row) => [row.assignedAdvisor.id, {
    value: row.assignedAdvisor.id, label: row.assignedAdvisor.fullName,
  }])).values()].sort((a, b) => a.label.localeCompare(b.label))
  const blockingSteps = [...new Set(records.flatMap((row) => row.blockingSteps))]
    .sort().map((value) => ({ value, label: statusLabel(value) }))
  const workflowOptions = [...new Set(records.flatMap((row) => row.workflowStatuses))]
    .sort().map((value) => ({ value, label: statusLabel(value) }))
  // Majors come from the records, as the server names them.
  const majors = [...new Set(records.map((row) => row.major).filter(Boolean))].sort().map((value) => ({ value, label: value }))
  const semesters = [...new Set([...SEMESTERS, ...records.map((row) => Number(row.currentSemester))
    .filter((value) => Number.isSafeInteger(value) && value > 0)])].sort((a, b) => a - b)
  const filters = [
    { key: 'studentType', label: 'Type', options: Object.values(STUDENT_TYPES).map((value) => ({ value, label: STUDENT_TYPE_LABELS[value] })) },
    { key: 'major', label: 'Major', options: majors },
    { key: 'workflowStatus', label: 'Workflow status', options: workflowOptions },
    { key: 'advisorId', label: 'Advisor', options: [{ value: NONE, label: 'Not assigned (advising students)' }, ...advisors] },
    { key: 'currentSemester', label: 'Semester', options: semesters.map((value) => ({ value, label: `Semester ${value}` })) },
    { key: 'academicStanding', label: 'Academic standing', options: statusOptions(ACADEMIC_STANDING) },
    { key: 'blockingStep', label: 'Blocking step', options: [{ value: NONE, label: 'None' }, ...blockingSteps] },
    { key: 'accountStatus', label: 'Account status', options: statusOptions(ACCOUNT_STATUS) },
  ].map((filter) => {
    const selected = values[filter.key]
    // A bookmarked selection stays visible even if its option is no longer
    // present in the latest data; Clear all still lets the user recover.
    return selected && !filter.options.some((option) => String(option.value) === selected)
      ? { ...filter, options: [...filter.options, { value: selected, label: 'Previously selected option' }] }
      : filter
  })

  const needle = search.trim().toLowerCase()
  const matching = records.filter((row) => {
    if (needle && ![row.fullName, row.email, row.studentId].some((value) => String(value ?? '').toLowerCase().includes(needle))) return false
    return FILTER_KEYS.every((key) => {
      if (!values[key]) return true
      if (key === 'advisorId' && values[key] === NONE) return row.studentType === STUDENT_TYPES.ADVISING && !row.assignedAdvisor
      if (key === 'blockingStep') return values[key] === NONE ? !row.blockingSteps.length : row.blockingSteps.includes(values[key])
      if (key === 'workflowStatus') return row.workflowStatuses.includes(values[key])
      return String(key === 'advisorId' ? row.assignedAdvisor?.id ?? '' : row[key] ?? '') === values[key]
    })
  }).sort((a, b) => {
    let comparison
    if (sort.key === 'updatedAt') comparison = (Date.parse(a.updatedAt) || 0) - (Date.parse(b.updatedAt) || 0)
    else if (sort.key === 'currentSemester') comparison = (Number(a.currentSemester) || 0) - (Number(b.currentSemester) || 0)
    else comparison = String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''), 'en', { numeric: true })
    return comparison * (sort.direction === 'asc' ? 1 : -1) || String(a.id).localeCompare(String(b.id))
  })
  const requestedPage = Number(params.get('page'))
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize))
  const page = Math.min(pageCount, Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1)
  const rows = matching.slice((page - 1) * pageSize, page * pageSize)
  const exportCsv = () => {
    // Export all matching rows, not only the current page. Prefix spreadsheet
    // formula markers so names and other text cannot execute as CSV formulas.
    const cell = (value) => {
      const text = String(value ?? '')
      const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(text) ? `'${text}` : text
      return `"${safe.replaceAll('"', '""')}"`
    }
    const header = ['Full name', 'GUC email', 'Student ID', 'Student type', 'Major', 'Current semester', 'Academic standing', 'Advisor', 'Workflow status', 'Blocking step', 'Last update']
    const content = [header, ...matching.map((row) => [
      row.fullName, row.email, row.studentId, STUDENT_TYPE_LABELS[row.studentType], row.major, row.currentSemester,
      row.academicStanding ? statusLabel(row.academicStanding) : 'Not available',
      row.studentType === STUDENT_TYPES.NORMAL ? 'Not applicable' : row.assignedAdvisor?.fullName ?? 'Not assigned',
      workflowText(row.workflowStatuses, 'No active academic term'),
      workflowText(row.blockingSteps), row.updatedAt ? formatDateTime(row.updatedAt) : '',
    ])].map((row) => row.map(cell).join(',')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8;' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'students.csv'
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const columns = [
    { key: 'fullName', header: 'Student', sortable: true, render: (row) => (
      <span className="flex items-center gap-3 py-2">
        <Avatar name={row.fullName} />
        <span className="flex min-w-0 max-w-44 flex-col">
          <span className="truncate font-medium text-ink-strong" title={row.fullName}>{row.fullName}</span>
          <span className="truncate text-caption text-ink-muted" title={row.email}>{row.email}</span>
        </span>
      </span>
    ) },
    { key: 'studentId', header: 'ID', mono: true, sortable: true, hideBelow: 'md', copy: 'student ID' },
    { key: 'studentType', header: 'Type', hideBelow: '2xl', render: (row) => <Badge dot={false} tone={row.studentType === STUDENT_TYPES.ADVISING ? 'review' : 'outline'}>{STUDENT_TYPE_LABELS[row.studentType] ?? 'Not set'}</Badge> },
    { key: 'major', header: 'Major', hideBelow: '2xl' },
    { key: 'currentSemester', header: 'Sem', mono: true, sortable: true, hideBelow: '2xl' },
    { key: 'academicStanding', header: 'Academic standing', hideBelow: 'xl', render: (row) => row.academicStanding ? <StatusBadge status={row.academicStanding} /> : 'Not available' },
    { key: 'advisor', header: 'Advisor', hideBelow: 'xl', render: (row) => row.studentType === STUDENT_TYPES.NORMAL ? 'Not applicable' : row.assignedAdvisor?.fullName ?? 'Not assigned' },
    { key: 'workflowStatus', header: 'Workflow status', render: (row) => <WorkflowBadges values={row.workflowStatuses} /> },
    { key: 'blockingStep', header: 'Blocking step', hideBelow: 'md', render: (row) => <WorkflowBadges values={row.blockingSteps} empty="None" /> },
    { key: 'updatedAt', header: 'Last update', sortable: true, hideBelow: '2xl', render: (row) => row.updatedAt ? <time dateTime={row.updatedAt} title={formatDateTime(row.updatedAt)}>{formatRelative(row.updatedAt)}</time> : 'Not available' },
  ]

  return (
    <>
      <PageHeader
        title="All Students"
        breadcrumbs={BREADCRUMBS}
        meta={[connected && !loading && !error ? plural(records.length, 'student') : 'Normal and advising students']}
        actions={<Button icon="download" onClick={exportCsv} disabledReason={loading ? 'Wait for student records to load' : error ? 'Reload student records before exporting' : !connected ? 'Student records are not available yet' : !matching.length ? 'No matching students to export' : undefined}>Export CSV</Button>}
      />
      {!connected && !loading && !error ? <Alert title="Student records are not available yet.">The directory will appear here once it is connected.</Alert> : null}
      <FilterBar search={{ value: search, onChange: (value) => updateParams({ q: value }), placeholder: 'Search by name, email or ID' }} filters={filters} values={values} onChange={(key, value) => updateParams({ [key]: value })} onClear={clearFilters} />
      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        error={error}
        errorTitle="Couldn't load students"
        onRetry={onRetry}
        caption="All students and their current scheduling workflow status"
        sort={sort}
        onSortChange={(next) => updateParams({ sort: next.key, direction: next.direction })}
        page={page}
        ref={tableRef}
        pageSize={pageSize}
        total={matching.length}
        onPageChange={(value) => updateParams({ page: value })}
        morph
        onRowClick={(row) => navigate(`/students/${encodeURIComponent(row.id)}/overview`, { viewTransition: true, state: { from: `${location.pathname}${location.search}`, preview: { fullName: row.fullName } } })}
        rowLabel={(row) => `Open ${row.fullName}, ${row.studentId}`}
        toolbar={<><span aria-live="polite">{loading ? 'Loading students' : error ? 'Students could not be loaded' : connected ? `${plural(matching.length, 'student')}${filtered ? ' matching your filters' : ''}` : 'Student directory'}</span><span>Sorted by {SORT_LABELS[sort.key]}, {sort.direction === 'desc' ? (sort.key === 'updatedAt' ? 'newest first' : 'descending') : (sort.key === 'updatedAt' ? 'oldest first' : 'ascending')}</span></>}
        empty={{
          title: !connected ? 'Waiting for student records' : filtered ? 'No students match your search' : 'No students to show',
          description: !connected ? 'Student records have not been loaded.' : filtered ? 'Try another name, email or ID, or clear your filters.' : 'Students will appear here when records are available.',
          action: filtered ? <Button onClick={clearFilters} icon="x">Clear filters</Button> : undefined,
        }}
      />
    </>
  )
}

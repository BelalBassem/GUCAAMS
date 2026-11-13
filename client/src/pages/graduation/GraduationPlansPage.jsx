import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import DateRangeFilter from '../../components/DateRangeFilter.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getGraduationPlans } from '../../services/graduationPlanService.js'
import { inDateRange, isValidDateRange } from '../../utils/dateRange.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { GRADUATION_PLAN_STATUS } from '../../utils/statuses.js'

const QUEUE_STATUSES = [GRADUATION_PLAN_STATUS.SUBMITTED, GRADUATION_PLAN_STATUS.ACCEPTED]
const COLUMNS = [
  { key: 'student', header: 'Student', render: ({ student }) => (
    <div className="flex flex-col"><span>{student?.fullName ?? 'Unavailable student'}</span><span className="font-mono text-caption text-ink-muted">{student?.studentId}</span></div>
  ) },
  { key: 'advisor', header: 'Advisor', render: ({ advisor }) => (
    <div className="flex flex-col"><span>{advisor?.fullName ?? 'Unavailable Advisor'}</span><span className="break-all text-caption text-ink-muted">{advisor?.email}</span></div>
  ) },
  { key: 'submittedAt', header: 'Submitted', render: ({ submittedAt }) => formatDateTime(submittedAt, 'Unavailable') },
  { key: 'status', header: 'Plan status', render: ({ status }) => <StatusBadge status={status} /> },
  { key: 'exitExam', header: 'Exit exam', render: ({ exitExam }) => exitExam ? <StatusBadge status={exitExam.status} /> : '—' },
]

export default function GraduationPlansPage() {
  const { user } = useAuth()
  const coordinator = user?.role === ROLES.COORDINATOR
  const permitted = coordinator || user?.role === ROLES.ADVISOR
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const query = useQuery({ queryKey: ['graduation-plans', user?.id, user?.role], queryFn: getGraduationPlans, enabled: permitted, retry: false })

  if (!permitted) return <EmptyState icon="lock" title="Graduation plans are unavailable for your role" />

  const plans = (query.data ?? []).filter((plan) => QUEUE_STATUSES.includes(plan.status) && (coordinator || plan.advisor?.id === String(user.id)))
  const values = { status: params.get('status') ?? '', advisor: coordinator ? params.get('advisor') ?? '' : '' }
  const range = { from: params.get('from') ?? '', to: params.get('to') ?? '' }
  const search = params.get('search') ?? ''
  const needle = search.trim().toLowerCase()
  const validRange = isValidDateRange(range)
  const advisors = new Map(plans.filter(({ advisor }) => advisor?.id).map(({ advisor }) => [advisor.id, advisor.fullName ?? advisor.email ?? 'Advisor']))
  if (values.advisor && !advisors.has(values.advisor)) advisors.set(values.advisor, 'Selected Advisor')
  const filters = [{ key: 'status', label: 'Plan status', options: [{ value: GRADUATION_PLAN_STATUS.SUBMITTED, label: 'Submitted' }, { value: GRADUATION_PLAN_STATUS.ACCEPTED, label: 'Accepted' }] }]
  if (coordinator) filters.push({ key: 'advisor', label: 'Advisor', options: [...advisors].map(([value, label]) => ({ value, label })) })

  const rows = validRange ? plans.filter((plan) => (
    (!values.status || plan.status === values.status)
    && (!values.advisor || plan.advisor?.id === values.advisor)
    && inDateRange(plan.submittedAt, range)
    && (!needle || [plan.student?.studentId, plan.advisor?.fullName, plan.advisor?.email].some((value) => value?.toLowerCase().includes(needle)))
  )).sort((left, right) => new Date(right.submittedAt) - new Date(left.submittedAt)) : []

  function updateFilters(changes) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next, { replace: true })
  }

  return (
    <>
      <PageHeader title="Graduation plans" back={{ label: coordinator ? 'Students' : 'Advising Students', to: coordinator ? '/students' : '/advising-students' }} />
      <FilterBar
        search={{ value: search, placeholder: 'Search student ID, Advisor name or GUC email', onChange: (value) => updateFilters({ search: value }) }}
        filters={filters}
        values={values}
        onChange={(key, value) => updateFilters({ [key]: value })}
        onClear={() => setParams({}, { replace: true })}
        active={Boolean(range.from || range.to)}
      >
        <DateRangeFilter label="Submitted" value={range} onChange={updateFilters} />
      </FilterBar>
      <DataTable
        caption="Submitted graduation plans"
        columns={COLUMNS}
        rows={rows}
        rowKey={(plan) => plan.id}
        loading={query.isPending}
        error={query.error}
        onRetry={query.refetch}
        empty={{ title: validRange ? 'No matching graduation plans' : 'Correct the submission dates', description: validRange ? 'Submitted plans appear here when they match your search and filters.' : 'The start date must be on or before the end date.' }}
        onRowClick={(plan) => navigate(`/graduation-plans/${encodeURIComponent(plan.id)}?${new URLSearchParams({ from: location.pathname + location.search })}`)}
        rowLabel={(plan) => `Open graduation plan for ${plan.student?.fullName ?? 'student'}`}
      />
    </>
  )
}

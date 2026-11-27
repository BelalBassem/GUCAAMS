import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import DecisionDialog from '../../components/DecisionDialog.jsx'
import DateRangeFilter from '../../components/DateRangeFilter.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import ReportDataToggle from '../../components/ReportDataToggle.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { demoGraduationPlans } from '../../mocks/reportData.js'
import { approveExitExam, getExitExamRequests, getGraduationPlans, rejectExitExam } from '../../services/graduationPlanService.js'
import { inDateRange, isValidDateRange } from '../../utils/dateRange.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { DECISIONS, EXIT_EXAM_STATUS, GRADUATION_PLAN_STATUS, exitExamReasonLabel } from '../../utils/statuses.js'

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

// Req 109: pending exit-exam requests, decided here by a Coordinator. A request is its own
// record, so it can be decided before the student's plan is submitted (the plan may need the
// approved exam to cover its failed course).
function PendingExitExams() {
  const client = useQueryClient()
  const toast = useToast()
  const [reviewing, setReviewing] = useState(null)
  const query = useQuery({ queryKey: ['exit-exam-requests', EXIT_EXAM_STATUS.PENDING], queryFn: () => getExitExamRequests({ status: EXIT_EXAM_STATUS.PENDING }), retry: false })
  const mutation = useMutation({
    mutationFn: ({ decision, note }) => (decision === DECISIONS.APPROVE ? approveExitExam : rejectExitExam)(reviewing.id, { note }),
    onSuccess: async (_, { decision }) => {
      toast.success(decision === DECISIONS.APPROVE ? 'Exit exam approved' : 'Exit exam rejected', { description: `${reviewing.student?.fullName ?? 'The student'} is notified.` })
      setReviewing(null)
      await Promise.all([client.invalidateQueries({ queryKey: ['exit-exam-requests'] }), client.invalidateQueries({ queryKey: ['graduation-plans'] })])
    },
    onError: async (error) => {
      if (error.status === 409) {
        setReviewing(null)
        toast.error(error.message)
        await query.refetch()
      }
    },
  })
  const requests = query.data ?? []
  if (query.isPending || (query.isSuccess && !requests.length)) return null

  return (
    <Card>
      <Card.Header title="Exit-exam requests awaiting a decision" description={query.error ? undefined : `${requests.length} pending`} />
      <Card.Body dense>
        {query.error ? <ErrorState compact title="Couldn't load exit-exam requests" error={query.error} onRetry={query.refetch} /> : (
          <ul className="divide-y divide-line">
            {requests.map((request) => (
              <li key={request.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 space-y-1 text-small">
                  <p className="font-medium text-ink-strong">{request.student?.fullName ?? 'Student'} <span className="font-mono text-ink-muted">{request.student?.studentId}</span></p>
                  <p><span className="font-mono">{request.course?.code}</span> {request.course?.name} · {exitExamReasonLabel(request.reasonType)}</p>
                  <p className="whitespace-pre-wrap text-ink-muted">{request.reason}</p>
                  <p className="text-caption text-ink-muted">Requested {formatDateTime(request.requestedAt, 'date unavailable')}{request.requestedBy?.fullName ? ` by ${request.requestedBy.fullName}` : ''}</p>
                </div>
                <Button size="sm" onClick={() => { mutation.reset(); setReviewing(request) }}>Review</Button>
              </li>
            ))}
          </ul>
        )}
      </Card.Body>
      <DecisionDialog
        open={Boolean(reviewing)}
        title="Review exit-exam request"
        description={reviewing ? `${reviewing.student?.fullName ?? 'Student'} · ${reviewing.course?.code ?? ''}` : undefined}
        approve={{ action: 'Approve exit exam', hint: 'The exam replaces the course in the graduation plan.' }}
        reject={{ action: 'Reject exit exam' }}
        noteRequired
        noteMinLength={1}
        onCancel={() => setReviewing(null)}
        onSubmit={(choice) => { if (!mutation.isPending) mutation.mutate(choice) }}
        loading={mutation.isPending}
        error={mutation.error?.message}
      />
    </Card>
  )
}

export default function GraduationPlansPage() {
  const { user } = useAuth()
  const coordinator = user?.role === ROLES.COORDINATOR
  const permitted = coordinator || user?.role === ROLES.ADVISOR
  const [params, setParams] = useSearchParams()
  const demo = params.get('data') === 'demo'
  const location = useLocation()
  const navigate = useNavigate()
  const query = useQuery({ queryKey: ['graduation-plans', user?.id, user?.role], queryFn: getGraduationPlans, enabled: permitted && !demo, retry: false })

  if (!permitted) return <EmptyState icon="lock" title="Graduation plans are unavailable for your role" />

  const plans = demo ? demoGraduationPlans : (query.data ?? []).filter((plan) => QUEUE_STATUSES.includes(plan.status) && (coordinator || plan.advisor?.id === String(user.id)))
  const values = { status: params.get('status') ?? '', advisor: coordinator ? params.get('advisor') ?? '' : '' }
  const range = { from: params.get('from') ?? '', to: params.get('to') ?? '' }
  const search = params.get('search') ?? ''
  const needle = search.trim().toLowerCase()
  const validRange = isValidDateRange(range)
  const advisors = new Map(plans.filter(({ advisor }) => advisor?.id).map(({ advisor }) => [advisor.id, advisor.fullName ?? advisor.email ?? 'Advisor']))
  if (values.advisor && !advisors.has(values.advisor)) advisors.set(values.advisor, 'Selected Advisor')
  const filters = [{ key: 'status', label: 'Plan status', options: [
    { value: GRADUATION_PLAN_STATUS.SUBMITTED, label: 'Submitted' },
    { value: GRADUATION_PLAN_STATUS.ACCEPTED, label: 'Accepted' },
    ...(demo ? [{ value: GRADUATION_PLAN_STATUS.DRAFT, label: 'Draft' }] : []),
  ] }]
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
      <PageHeader
        title="Graduation plans"
        back={{ label: coordinator ? 'Students' : 'Advising Students', to: coordinator ? '/students' : '/advising-students' }}
        meta={[demo ? 'Demo data · Fictional plans' : null]}
        actions={<ReportDataToggle demo={demo} onChange={setParams} />}
      />
      {coordinator && !demo ? <PendingExitExams /> : null}
      <FilterBar
        search={{ value: search, placeholder: 'Search student ID, Advisor name or GUC email', onChange: (value) => updateFilters({ search: value }) }}
        filters={filters}
        values={values}
        onChange={(key, value) => updateFilters({ [key]: value })}
        onClear={() => setParams(demo ? { data: 'demo' } : {}, { replace: true })}
        active={Boolean(range.from || range.to)}
      >
        <DateRangeFilter label="Submitted" value={range} onChange={updateFilters} />
      </FilterBar>
      <DataTable
        caption={demo ? 'Demo graduation plans' : 'Submitted graduation plans'}
        columns={COLUMNS}
        rows={rows}
        rowKey={(plan) => plan.id}
        loading={!demo && query.isPending}
        error={demo ? null : query.error}
        onRetry={query.refetch}
        empty={{ title: validRange ? 'No matching graduation plans' : 'Correct the submission dates', description: validRange ? 'Submitted plans appear here when they match your search and filters.' : 'The start date must be on or before the end date.' }}
        morph
        onRowClick={demo ? undefined : (plan) => navigate(`/graduation-plans/${encodeURIComponent(plan.id)}?${new URLSearchParams({ from: location.pathname + location.search })}`, { viewTransition: true })}
        rowLabel={(plan) => `Open graduation plan for ${plan.student?.fullName ?? 'student'}`}
      />
    </>
  )
}

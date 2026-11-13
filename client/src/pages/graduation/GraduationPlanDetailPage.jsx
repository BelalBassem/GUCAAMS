import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import DecisionDialog from '../../components/DecisionDialog.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { acceptGraduationPlan, approveExitExam, getGraduationPlan, rejectExitExam, rejectGraduationPlan } from '../../services/graduationPlanService.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { DECISIONS, EXIT_EXAM_STATUS, GRADUATION_PLAN_STATUS } from '../../utils/statuses.js'

const DECISION_ACTIONS = {
  plan: { [DECISIONS.APPROVE]: acceptGraduationPlan, [DECISIONS.REJECT]: rejectGraduationPlan },
  exam: { [DECISIONS.APPROVE]: approveExitExam, [DECISIONS.REJECT]: rejectExitExam },
}

function PlanCourses({ courses, empty }) {
  if (!courses.length) return <p className="text-small text-ink-muted">{empty}</p>
  return (
    <ul className="divide-y divide-line">
      {courses.map((course) => (
        <li key={course.courseId} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 first:pt-0 last:pb-0">
          <span className="text-small"><span className="font-mono">{course.code}</span> {course.name}</span>
          <span className="text-caption text-ink-muted">{course.creditHours} credit hours</span>
        </li>
      ))}
    </ul>
  )
}

export default function GraduationPlanDetailPage() {
  const { user } = useAuth()
  const { planId } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const client = useQueryClient()
  const toast = useToast()
  const [review, setReview] = useState(null)
  const coordinator = user?.role === ROLES.COORDINATOR
  const permitted = coordinator || user?.role === ROLES.ADVISOR
  const candidate = params.get('from')
  const back = candidate && /^\/graduation-plans(\?[^#]*)?$/.test(candidate) ? candidate : '/graduation-plans'
  const queryKey = ['graduation-plan-review', planId, user?.id, user?.role]
  const query = useQuery({ queryKey, queryFn: () => getGraduationPlan(planId), enabled: Boolean(permitted && planId), retry: false })
  const plan = query.data
  const visible = plan && [GRADUATION_PLAN_STATUS.SUBMITTED, GRADUATION_PLAN_STATUS.ACCEPTED].includes(plan.status)
    && (coordinator || plan.advisor?.id === String(user?.id))
  const exam = visible ? plan.exitExam : null
  const examPending = exam?.status === EXIT_EXAM_STATUS.PENDING
  const canReviewPlan = visible && coordinator && plan.status === GRADUATION_PLAN_STATUS.SUBMITTED

  const mutation = useMutation({
    mutationFn: ({ decision, note }) => DECISION_ACTIONS[review][decision](planId, { note }),
    onSuccess: async (next, { decision }) => {
      client.setQueryData(queryKey, next)
      await Promise.all([
        client.invalidateQueries({ queryKey: ['graduation-plans'] }),
        client.invalidateQueries({ queryKey: ['student-graduation-plan', plan.student?.id] }),
      ])
      setReview(null)
      if (review === 'exam') {
        toast.success(decision === DECISIONS.APPROVE ? 'Exit exam approved' : 'Exit exam rejected')
      } else if (decision === DECISIONS.REJECT) {
        toast.success('Plan returned to the advisor as a draft')
        navigate(back, { replace: true })
      } else {
        toast.success('Graduation plan accepted')
      }
    },
    onError: async (error) => {
      if (['NOT_PENDING', 'NOT_SUBMITTED'].includes(error.code)) {
        setReview(null)
        toast.error(error.message)
        await Promise.all([query.refetch(), client.invalidateQueries({ queryKey: ['graduation-plans'] })])
      }
    },
  })

  function openReview(type) {
    mutation.reset()
    setReview(type)
  }

  const reviewingExam = review === 'exam'
  const unavailable = !visible || query.error?.status === 404
  return (
    <>
      <PageHeader
        title={visible ? plan.student?.fullName ?? 'Graduation plan' : 'Graduation plan'}
        back={{ label: 'Graduation plans', to: back }}
        badge={visible ? <StatusBadge status={plan.status} /> : null}
        meta={visible ? [plan.student?.studentId, plan.advisor?.fullName, formatDateTime(plan.submittedAt)] : []}
      />
      {permitted && query.isPending ? (
        <div aria-busy="true" aria-label="Loading graduation plan"><Skeleton className="h-40 w-full" /></div>
      ) : permitted && query.error && query.error.status !== 404 ? (
        <ErrorState title="Couldn't load the graduation plan" error={query.error} onRetry={query.refetch} />
      ) : !permitted || unavailable ? (
        <EmptyState icon="lock" title="Graduation plan unavailable" description="Return to the queue to choose a submitted plan you can review." />
      ) : (
        <div className="space-y-5">
          <div className="grid items-start gap-4 lg:grid-cols-3">
            {plan.terms.map((term) => (
              <Card key={term.key}>
                <Card.Header title={term.name} description={`${term.courses.reduce((sum, course) => sum + course.creditHours, 0)} of ${term.creditLimit} credit hours`} />
                <Card.Body dense><PlanCourses courses={term.courses} empty="No courses assigned." /></Card.Body>
              </Card>
            ))}
          </div>
          {plan.unplaced.length ? <Card><Card.Header title="Unplaced courses" /><Card.Body dense><PlanCourses courses={plan.unplaced} /></Card.Body></Card> : null}
          {plan.problems.length ? (
            <Card><Card.Header title="Placement issues" /><Card.Body dense><ul className="list-disc space-y-1 pl-5 text-small">{plan.problems.map((problem, index) => <li key={index}>{problem.message}</li>)}</ul></Card.Body></Card>
          ) : null}
          <Card>
            <Card.Header title="Exit-exam request" actions={exam ? <StatusBadge status={exam.status} /> : null} />
            <Card.Body dense className="space-y-2 text-small">
              {exam ? (
                <>
                  <p className="font-medium">{exam.course?.code} {exam.course?.name}</p>
                  <p className="whitespace-pre-wrap">{exam.reason}</p>
                  {exam.response?.note ? <p className="whitespace-pre-wrap text-ink-muted">Response · {exam.response.note}</p> : null}
                </>
              ) : <p className="text-ink-muted">No exit exam requested.</p>}
            </Card.Body>
            {canReviewPlan && examPending ? <Card.Footer><Button onClick={() => openReview('exam')}>Review exit exam</Button></Card.Footer> : null}
          </Card>
          {plan.decision?.note ? <Card><Card.Header title="Plan decision" /><Card.Body dense><p className="whitespace-pre-wrap text-small">{plan.decision.note}</p></Card.Body></Card> : null}
          {canReviewPlan ? <div className="flex justify-end"><Button variant="primary" onClick={() => openReview('plan')}>Review graduation plan</Button></div> : null}
        </div>
      )}
      <DecisionDialog
        open={Boolean(review && canReviewPlan)}
        title={reviewingExam ? 'Review exit-exam request' : 'Review graduation plan'}
        description={plan?.student?.fullName}
        approve={reviewingExam ? { action: 'Approve exit exam' } : { title: 'Accept', action: 'Accept plan' }}
        reject={{ action: reviewingExam ? 'Reject exit exam' : 'Reject plan', hint: reviewingExam ? undefined : 'Returns the plan to the advisor as a draft.' }}
        noteRequired
        noteMinLength={1}
        approveDisabledReason={!reviewingExam && examPending ? 'Decide the pending exit-exam request first.' : undefined}
        onCancel={() => setReview(null)}
        onSubmit={(choice) => { if (!mutation.isPending) mutation.mutate(choice) }}
        loading={mutation.isPending}
        error={mutation.error?.message}
      />
    </>
  )
}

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
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { acceptGraduationPlan, approveExitExam, getGraduationPlan, rejectExitExam, rejectGraduationPlan } from '../../services/graduationPlanService.js'
import { formatDateTime, plural } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { DECISIONS, EXIT_EXAM_STATUS, GRADUATION_PLAN_STATUS, exitExamReasonLabel } from '../../utils/statuses.js'
import GraduationStaircase from './GraduationStaircase.jsx'
import PlanViewSwitch from './PlanViewSwitch.jsx'
import SummerOfferingWarning from './SummerOfferingWarning.jsx'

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
          <SummerOfferingWarning course={course} />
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
  // Idea 9: the submitted plan as a staircase, or the original list (Simple view: list only).
  const simple = useSimpleView()
  const [view, setView] = useState('stairs')
  const stairs = !simple && view === 'stairs'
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
  // An exit exam is its own request (108-109): a Coordinator decides it whenever it is pending.
  const canReviewExam = visible && coordinator && examPending

  const mutation = useMutation({
    mutationFn: ({ decision, note }) => DECISION_ACTIONS[review][decision](review === 'exam' ? exam.id : planId, { note }),
    onSuccess: async (next, { decision }) => {
      // A plan decision answers with the plan; an exam decision with the exam, so reload the plan.
      if (review === 'exam') await query.refetch()
      else client.setQueryData(queryKey, next)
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
      // 409: someone decided it first.
      if (error.status === 409) {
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
          {simple ? null : <div className="flex justify-end"><PlanViewSwitch view={view} onChange={setView} /></div>}
          {stairs ? (
            <Card>
              <Card.Body>
                <GraduationStaircase
                  label={`Graduation staircase of ${plan.student?.fullName ?? 'the student'}`}
                  done={!plan.unplaced.length}
                  steps={plan.terms.map((term) => ({
                    key: term.key,
                    name: term.name,
                    hours: term.plannedHours,
                    limit: term.creditLimit,
                    courses: term.courses,
                    warning: term.extraHoursNeeded ? `${plural(term.extraHoursNeeded, 'hour')} above the standard ${term.standardLimit}: needs extra hours.` : undefined,
                  }))}
                />
              </Card.Body>
            </Card>
          ) : (
          <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {plan.terms.map((term) => (
              <Card key={term.key}>
                <Card.Header title={term.name} description={`${term.plannedHours} of ${term.creditLimit} credit hours`} />
                <Card.Body dense className="space-y-2">
                  {term.extraHoursNeeded ? <p className="text-caption text-ink-muted">{plural(term.extraHoursNeeded, 'hour')} above the standard {term.standardLimit}: needs extra hours.</p> : null}
                  <PlanCourses courses={term.courses} empty="No courses assigned." />
                </Card.Body>
              </Card>
            ))}
          </div>
          )}
          {plan.electives?.required ? <p className="text-small text-ink-muted">Electives planned: {plan.electives.planned} of {plan.electives.required}.</p> : null}
          {plan.unplaced.length ? <Card><Card.Header title="Unplaced required courses" /><Card.Body dense><PlanCourses courses={plan.unplaced} /></Card.Body></Card> : null}
          {plan.problems.length ? (
            <Card><Card.Header title="Placement issues" /><Card.Body dense><ul className="list-disc space-y-1 pl-5 text-small">{plan.problems.map((problem, index) => <li key={index}>{problem.message}</li>)}</ul></Card.Body></Card>
          ) : null}
          <Card>
            <Card.Header title="Exit-exam request" actions={exam ? <StatusBadge status={exam.status} /> : null} />
            <Card.Body dense className="space-y-2 text-small">
              {exam ? (
                <>
                  <p className="font-medium">{exam.course?.code} {exam.course?.name}</p>
                  <p className="text-ink-muted">{exitExamReasonLabel(exam.reasonType)} · requested {formatDateTime(exam.requestedAt, 'date unavailable')}{exam.requestedBy?.fullName ? ` by ${exam.requestedBy.fullName}` : ''}</p>
                  <p className="whitespace-pre-wrap">{exam.reason}</p>
                  {exam.response?.note ? <p className="whitespace-pre-wrap text-ink-muted">Response · {exam.response.note}</p> : null}
                </>
              ) : <p className="text-ink-muted">No exit exam requested.</p>}
            </Card.Body>
            {canReviewExam ? <Card.Footer><Button onClick={() => openReview('exam')}>Review exit exam</Button></Card.Footer> : null}
          </Card>
          {plan.reviews.length ? (
            <Card>
              <Card.Header title="Coordinator decisions" />
              <Card.Body dense>
                <ul className="divide-y divide-line">
                  {plan.reviews.map((entry, index) => (
                    <li key={index} className="space-y-1 py-2 first:pt-0 last:pb-0 text-small">
                      <p className="flex flex-wrap items-center gap-2"><StatusBadge status={entry.decision} /><span className="text-ink-muted">{formatDateTime(entry.decidedAt, 'Date unavailable')}</span></p>
                      <p className="whitespace-pre-wrap">{entry.note}</p>
                    </li>
                  ))}
                </ul>
              </Card.Body>
            </Card>
          ) : null}
          {canReviewPlan ? <div className="flex justify-end"><Button variant="primary" onClick={() => openReview('plan')}>Review graduation plan</Button></div> : null}
        </div>
      )}
      <DecisionDialog
        open={Boolean(review === 'exam' ? canReviewExam : review && canReviewPlan)}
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

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { getMyExitExamRequests, getMyGraduationPlan } from '../../services/graduationPlanService.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { GRADUATION_PLAN_STATUS, exitExamReasonLabel } from '../../utils/statuses.js'
import GraduationStaircase from './GraduationStaircase.jsx'
import PlanViewSwitch from './PlanViewSwitch.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import SummerOfferingWarning from './SummerOfferingWarning.jsx'

function GraduationTerm({ term }) {
  const hours = term.courses.reduce((total, course) => total + course.creditHours, 0)
  return (
    <Card>
      <Card.Header title={term.name} description={`${hours} ${hours === 1 ? 'credit hour' : 'credit hours'}`} />
      <Card.Body dense>
        {term.courses.length ? (
          <ul className="divide-y divide-line">
            {term.courses.map((course) => (
              <li key={course.courseId} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 first:pt-0 last:pb-0">
                <span className="text-small"><span className="font-mono">{course.code}</span> {course.name}</span>
                <span className="text-caption text-ink-muted">{course.creditHours} {course.creditHours === 1 ? 'hour' : 'hours'}</span>
                <SummerOfferingWarning course={course} />
              </li>
            ))}
          </ul>
        ) : <p className="text-small text-ink-muted">No courses planned for this term.</p>}
      </Card.Body>
    </Card>
  )
}

function ExitExamSummary({ exam }) {
  return (
    <Card>
      <Card.Header title="Exit exam" actions={exam ? <StatusBadge status={exam.status} /> : null} />
      <Card.Body dense>
        {exam ? (
          <dl className="grid gap-4 sm:grid-cols-2">
            <Detail label="Course">{exam.course ? `${exam.course.code} ${exam.course.name}` : 'Course details unavailable'}</Detail>
            <Detail label="Requested">{formatDateTime(exam.requestedAt, 'Date unavailable')}</Detail>
            <Detail label="Reason">{exitExamReasonLabel(exam.reasonType)}</Detail>
            <Detail label="Decided">{exam.response?.decidedAt ? formatDateTime(exam.response.decidedAt) : 'Not decided yet'}</Detail>
            <Detail label="Coordinator response" className="sm:col-span-2">
              <span className="whitespace-pre-wrap">{exam.response?.note || 'No response recorded yet.'}</span>
            </Detail>
          </dl>
        ) : <p className="text-small text-ink-muted">Your advisor has not requested an exit exam for you.</p>}
      </Card.Body>
    </Card>
  )
}

export default function MyGraduationPlanPage() {
  const { user } = useAuth()
  const permitted = user?.role === ROLES.ADVISING_STUDENT
  const query = useQuery({
    queryKey: ['my-graduation-plan', user?.id],
    queryFn: getMyGraduationPlan,
    enabled: permitted,
    retry: false,
  })
  // Req 115: the exit-exam request and the coordinator's response, with or without an accepted plan.
  const examsQuery = useQuery({ queryKey: ['my-exit-exams', user?.id], queryFn: getMyExitExamRequests, enabled: permitted, retry: false })
  const plan = query.isSuccess && query.data?.status === GRADUATION_PLAN_STATUS.ACCEPTED ? query.data : null
  const latestExam = examsQuery.data?.[0] ?? null
  const schedule = { label: 'My Schedule', to: '/schedule' }
  // Idea 9: the accepted plan as a staircase, or the original list (Simple view: list only).
  const simple = useSimpleView()
  const [view, setView] = useState('stairs')
  const stairs = !simple && view === 'stairs'

  return (
    <>
      <PageHeader
        title="My graduation plan"
        back={schedule}
        badge={plan ? <StatusBadge status={plan.status} /> : null}
        meta={plan?.advisor?.fullName ? [`Advisor · ${plan.advisor.fullName}`] : []}
      />
      {!permitted ? <EmptyState icon="lock" title="Graduation plan is unavailable for your role" /> : query.isPending ? (
        <div aria-busy="true" aria-label="Loading graduation plan"><Skeleton className="h-40 w-full" /></div>
      ) : query.error && query.error.status !== 404 ? (
        <ErrorState title="Couldn't load your graduation plan" error={query.error} onRetry={query.refetch} />
      ) : (
        <div className="space-y-5">
          {plan ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                {plan.decision?.note ? <p className="text-small text-ink-muted">Accepted {formatDateTime(plan.decision.decidedAt, '')}: {plan.decision.note}</p> : null}
                {simple ? null : <span className="ml-auto"><PlanViewSwitch view={view} onChange={setView} /></span>}
              </div>
              {stairs ? (
                <Card>
                  <Card.Body>
                    <GraduationStaircase
                      label="Your graduation staircase"
                      done
                      steps={plan.terms.map((term) => ({
                        key: term.key,
                        name: term.name,
                        hours: term.plannedHours ?? term.courses.reduce((total, course) => total + course.creditHours, 0),
                        limit: term.creditLimit,
                        courses: term.courses,
                      }))}
                    />
                  </Card.Body>
                </Card>
              ) : (
                <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  {plan.terms.map((term) => <GraduationTerm key={term.key} term={term} />)}
                </div>
              )}
            </>
          ) : (
            <Card>
              <EmptyState icon="flag" title="No accepted graduation plan yet" description="Your plan will appear here once a coordinator accepts it." action={<Button to={schedule.to}>Go to My Schedule</Button>} />
            </Card>
          )}
          {examsQuery.error ? <ErrorState compact title="Couldn't load your exit-exam request" error={examsQuery.error} onRetry={examsQuery.refetch} />
            : examsQuery.isPending ? <LoadingSection rows={2} label="Loading your exit-exam request…" /> : <ExitExamSummary exam={latestExam} />}
        </div>
      )}
    </>
  )
}

import { useQuery } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getMyGraduationPlan } from '../../services/graduationPlanService.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { GRADUATION_PLAN_STATUS } from '../../utils/statuses.js'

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
            <Detail label="Coordinator response" className="sm:col-span-2">
              <span className="whitespace-pre-wrap">{exam.response?.note || 'No response recorded yet.'}</span>
            </Detail>
          </dl>
        ) : <p className="text-small text-ink-muted">No exit-exam request is listed on this plan.</p>}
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
  const plan = query.isSuccess && query.data?.status === GRADUATION_PLAN_STATUS.ACCEPTED ? query.data : null
  const schedule = { label: 'My Schedule', to: '/schedule' }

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
      ) : !plan ? (
        <Card>
          <EmptyState icon="flag" title="No accepted graduation plan yet" description="Your plan will appear here once a coordinator accepts it." action={<Button to={schedule.to}>Go to My Schedule</Button>} />
        </Card>
      ) : (
        <div className="space-y-5">
          <div className="grid items-start gap-4 lg:grid-cols-3">
            {plan.terms.map((term) => <GraduationTerm key={term.key} term={term} />)}
          </div>
          <ExitExamSummary exam={plan.exitExam} />
        </div>
      )}
    </>
  )
}

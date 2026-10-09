import { useQuery } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { getStudentSchedule } from '../../services/scheduleService.js'
import { cn } from '../../utils/cn.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'
import { statusLabel } from '../../utils/statuses.js'
import { SESSION_TYPE_LABELS, dayLabel, findClashes, totalCreditHours, weekSummary } from '../../utils/timetable.js'

const WHO_SEES_WHAT = [
  ['Advisor, Coordinator', 'Draft and later'],
  ['Administrator', 'Read-only'],
  ['Student', 'Review-ready or processed'],
]

const sessionName = (session) => [session.code, SESSION_TYPE_LABELS[session.type], session.group].filter(Boolean).join(' ')

function Fact({ label, mono = false, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-small text-ink-muted">{label}</dt>
      <dd className={cn('text-right text-small font-medium text-ink-strong', mono && 'font-mono')}>{children}</dd>
    </div>
  )
}

/**
 * Schedule tab of the student detail hub: the student's weekly timetable as
 * staff see it (req 31). Read-only in Sprint 1.
 *
 * student: { id, fullName, studentType }
 */
export default function StudentScheduleTab({ student }) {
  const { user } = useAuth()
  const { data: schedule, isPending, error, refetch } = useQuery({ queryKey: ['schedule', 'student', student.id], queryFn: () => getStudentSchedule(student), retry: false })
  const firstName = student.fullName.split(' ')[0]
  const isAdvising = student.studentType === STUDENT_TYPES.ADVISING

  if (isPending) {
    return (
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]" aria-busy="true" aria-label={`Loading ${firstName}'s schedule`}>
        <Skeleton className="h-130 w-full rounded-lg" />
        <Skeleton className="h-60 w-full rounded-lg" />
      </div>
    )
  }

  // The server lets advisors and coordinators read advising students' schedules only.
  if (error?.status === 403 && !isAdvising) {
    return (
      <Card>
        <EmptyState icon="lock" title="Not available for your role" description={`${firstName} is a normal student. Only an Administrator can open a normal student's schedule.`} />
      </Card>
    )
  }

  if (error) {
    return (
      <Card>
        <ErrorState title={`Couldn't load ${firstName}'s schedule`} error={error} onRetry={refetch} />
      </Card>
    )
  }

  const term = schedule.term?.name ?? ''
  const termText = term || 'this term'

  if (!schedule.available) {
    return (
      <Card>
        <EmptyState
          icon="calendar"
          title={statusLabel(schedule.status)}
          description={
            isAdvising
              ? `No schedule has been started for ${firstName} in ${termText}. It appears here as soon as the advisor saves a draft.`
              : `${firstName} isn't assigned to a study group for ${termText}, so there is no schedule yet. A normal student's schedule comes from their group's published template.`
          }
          action={
            !isAdvising && user.role === ROLES.COORDINATOR ? (
              <Button to="/schedule-templates" icon="calendar">
                Go to Schedule Templates
              </Button>
            ) : null
          }
        />
      </Card>
    )
  }

  const clashes = findClashes(schedule.sessions)
  const week = weekSummary(schedule.sessions)
  const creditHours = totalCreditHours(schedule.courses)

  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-section font-semibold text-ink-strong">{term ? `${term} schedule` : 'Schedule'}</h2>
            <StatusBadge status={schedule.status} />
            {user.role === ROLES.ADMINISTRATOR ? (
              <Badge tone="outline" dot={false}>
                Read-only
              </Badge>
            ) : null}
          </div>
          {schedule.updatedAt ? (
            <span className="text-small text-ink-muted">
              Saved{schedule.updatedBy ? ` by ${schedule.updatedBy}` : ''}, {formatDateTime(schedule.updatedAt)}
            </span>
          ) : null}
        </div>
        {clashes.map((clash) => (
          <Alert key={`${clash.day}-${clash.slot}`} tone="danger" title={`Clash on ${dayLabel(clash.day)}, slot ${clash.slot}.`}>
            {clash.sessions.map(sessionName).join(' and ')} overlap.
          </Alert>
        ))}
        <WeeklyTimetable sessions={schedule.sessions} label={`${student.fullName}'s schedule for ${termText}`} />
      </div>

      <aside className="flex min-w-0 flex-col gap-5">
        {isAdvising && !schedule.visibleToStudent ? (
          <Alert tone="locked" icon="eye" title={`${firstName} can't see this yet.`}>
            A draft stays hidden from the student until it is Ready for Student Review.
          </Alert>
        ) : null}
        <Card>
          <Card.Header title="Summary" />
          <Card.Body dense className="py-2">
            <dl className="divide-y divide-line">
              {schedule.group ? (
                <Fact label="Study group" mono>
                  {schedule.group}
                </Fact>
              ) : null}
              <Fact label="Courses" mono>
                {schedule.courses.length}
              </Fact>
              {creditHours == null ? null : (
                <Fact label="Credit hours" mono>
                  {creditHours}
                </Fact>
              )}
              <Fact label="Sessions" mono>
                {week.sessions}
              </Fact>
              <Fact label={week.daysOff.length > 1 ? 'Days off' : 'Day off'}>{week.daysOff.join(', ') || 'None'}</Fact>
              <Fact label="Earliest start" mono>
                {week.earliestStart}
              </Fact>
              <Fact label="Latest finish" mono>
                {week.latestFinish}
              </Fact>
            </dl>
          </Card.Body>
        </Card>
        {isAdvising ? (
          <Card>
            <Card.Header title="Who sees what" />
            <Card.Body dense className="py-2">
              <dl className="divide-y divide-line">
                {WHO_SEES_WHAT.map(([who, what]) => (
                  <Fact key={who} label={who}>
                    {what}
                  </Fact>
                ))}
              </dl>
            </Card.Body>
          </Card>
        ) : null}
      </aside>
    </div>
  )
}

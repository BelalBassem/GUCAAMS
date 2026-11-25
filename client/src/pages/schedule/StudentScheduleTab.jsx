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
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES, STUDENT_TYPES } from '../../utils/roles.js'
import { statusLabel } from '../../utils/statuses.js'
import { SESSION_TYPE_LABELS, dayLabel, findClashes, totalCreditHours, weekSummary } from '../../utils/timetable.js'

const sessionName = (session) => [session.code, SESSION_TYPE_LABELS[session.type], session.group].filter(Boolean).join(' ')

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
      <div className="flex flex-col gap-3" aria-busy="true" aria-label={`Loading ${firstName}'s schedule`}>
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-130 w-full rounded-lg" />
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

  const summary = [
    schedule.group ? { label: 'Study group', value: schedule.group, mono: true } : null,
    { label: 'Courses', value: schedule.courses.length, mono: true },
    creditHours == null ? null : { label: 'Credit hours', value: creditHours, mono: true },
    { label: 'Sessions', value: week.sessions, mono: true },
    { label: week.daysOff.length > 1 ? 'Days off' : 'Day off', value: week.daysOff.join(', ') || 'None' },
    { label: 'Earliest start', value: week.earliestStart, mono: true },
    { label: 'Latest finish', value: week.latestFinish, mono: true },
  ].filter(Boolean)

  return (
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
      {isAdvising && !schedule.visibleToStudent ? (
        <Alert tone="locked" icon="eye" title={`${firstName} can't see this yet.`}>
          A draft stays hidden from the student until it is Ready for Student Review.
        </Alert>
      ) : null}
      {clashes.map((clash) => (
        <Alert key={`${clash.day}-${clash.slot}`} tone="danger" title={`Clash on ${dayLabel(clash.day)}, slot ${clash.slot}.`}>
          {clash.sessions.map(sessionName).join(' and ')} overlap.
        </Alert>
      ))}
      <WeeklyTimetable sessions={schedule.sessions} summary={summary} label={`${student.fullName}'s schedule for ${termText}`} />
    </div>
  )
}

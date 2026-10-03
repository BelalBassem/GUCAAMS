import { useQuery } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { getMySchedule } from '../../services/scheduleService.js'
import { cn } from '../../utils/cn.js'
import { formatDate, formatDateTime, formatTerm, formatTimeRange, plural } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { ADVISING_STATUS } from '../../utils/statuses.js'
import { SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, nextSession, slotTimes, weekSummary } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Schedule' }, { label: 'My Schedule' }]
const NOT_PROCESSED = 'Available once your schedule is processed'

function Fact({ label, mono = false, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-small text-ink-muted">{label}</dt>
      <dd className={cn('text-right text-small font-medium text-ink-strong', mono && 'font-mono')}>{children}</dd>
    </div>
  )
}

function NextClassCard({ sessions }) {
  const next = nextSession(sessions)
  if (!next) return null
  const { session, date, inProgress, following } = next
  const times = slotTimes(session.slot)
  return (
    <Card>
      <Card.Header title={inProgress ? 'In progress' : 'Next class'} actions={<span className="text-caption text-ink-muted">{formatDate(date)}</span>} />
      <Card.Body dense className="flex flex-col gap-3">
        <div className={cn('flex flex-col gap-0.5 rounded-md border px-2.5 py-2', SESSION_TYPE_CLASSES[session.type])}>
          <span className="flex items-center justify-between gap-1.5">
            <span className="font-mono text-caption font-semibold">{session.code}</span>
            <span className="text-overline font-semibold tracking-wider uppercase">{SESSION_TYPE_LABELS[session.type]}</span>
          </span>
          <span className="text-small font-medium text-ink-strong">{session.name}</span>
          <span className="mt-1.5 flex items-center justify-between gap-1.5 font-mono text-caption">
            <span>
              {session.group} · {session.room}
            </span>
            <span>{formatTimeRange(times.start, times.end)}</span>
          </span>
        </div>
        <p className="text-small text-ink-muted">
          {following ? (
            <>
              Then {SESSION_TYPE_LABELS[following.type]} <span className="font-mono">{following.group}</span> in <span className="font-mono">{following.room}</span> at{' '}
              <span className="font-mono">{slotTimes(following.slot).start}</span>.
            </>
          ) : (
            'Nothing else that day.'
          )}
        </p>
      </Card.Body>
    </Card>
  )
}

function WeekCard({ sessions }) {
  const week = weekSummary(sessions)
  return (
    <Card>
      <Card.Header title="This week" />
      <Card.Body dense className="py-2">
        <dl className="divide-y divide-line">
          <Fact label="Sessions" mono>
            {week.sessions}
          </Fact>
          <Fact label="Contact hours" mono>
            {week.contactHours} h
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
  )
}

function Loading() {
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]" aria-busy="true" aria-label="Loading your schedule">
      <Skeleton className="h-130 w-full rounded-lg" />
      <div className="flex flex-col gap-5">
        <Skeleton className="h-44 w-full rounded-lg" />
        <Skeleton className="h-60 w-full rounded-lg" />
      </div>
    </div>
  )
}

// The signed-in student's weekly schedule, with download and print once it is
// processed (reqs 31, 49).
export default function MySchedulePage() {
  const { user } = useAuth()
  const toast = useToast()
  const { data: schedule, isPending, error, refetch } = useQuery({ queryKey: ['schedule', 'me'], queryFn: getMySchedule })

  const isAdvising = user.role === ROLES.ADVISING_STUDENT
  const term = schedule ? formatTerm(schedule.term.season, schedule.term.year) : ''
  const shown = Boolean(schedule?.available)
  const creditHours = shown ? schedule.courses.reduce((total, course) => total + course.creditHours, 0) : 0
  const lockedReason = shown && !schedule.processed ? NOT_PROCESSED : undefined

  // The browser names a saved PDF after the document title.
  const print = () => {
    const title = document.title
    document.title = `Schedule ${user.studentId} ${term}`
    window.print()
    document.title = title
  }

  const download = () => {
    toast.info('Choose "Save as PDF" as the destination', { description: 'The print window is opening.' })
    print()
  }

  return (
    <>
      <div className="flex flex-col gap-5 print:hidden">
        <PageHeader
          breadcrumbs={BREADCRUMBS}
          title="My Schedule"
          badge={schedule ? <StatusBadge status={schedule.status} /> : null}
          meta={
            shown
              ? [
                  term,
                  schedule.group ? (
                    <>
                      Group <span className="font-mono">{schedule.group}</span>
                    </>
                  ) : null,
                  `${plural(schedule.courses.length, 'course')}, ${plural(creditHours, 'credit hour')}`,
                  schedule.updatedAt ? `Updated ${formatDateTime(schedule.updatedAt)}` : null,
                ]
              : [term]
          }
          actions={
            shown ? (
              <>
                <Button icon="print" disabledReason={lockedReason} onClick={print}>
                  Print
                </Button>
                <Button variant="primary" icon="download" disabledReason={lockedReason} onClick={download}>
                  Download PDF
                </Button>
              </>
            ) : null
          }
        />

        {isPending ? (
          <Loading />
        ) : error ? (
          <Card>
            <ErrorState title="Couldn't load your schedule" error={error} onRetry={refetch} />
          </Card>
        ) : !shown ? (
          <Card>
            <EmptyState
              icon="calendar"
              title="Your schedule isn't available yet"
              description={
                isAdvising
                  ? `Your advisor is still preparing your ${term} schedule. It appears here once it is Ready for Student Review.`
                  : `You haven't been assigned to a study group for ${term} yet. Your schedule appears here as soon as you are.`
              }
              action={
                isAdvising ? (
                  <Button to="/preferences" icon="sliders">
                    Review my preferences
                  </Button>
                ) : (
                  <Button to="/courses" icon="book">
                    View my courses
                  </Button>
                )
              }
            />
          </Card>
        ) : (
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
            <div className="flex min-w-0 flex-col gap-3">
              {schedule.status === ADVISING_STATUS.READY_FOR_STUDENT_REVIEW ? (
                <Alert tone="info" icon="eye" title="Ready for your review.">
                  This is the schedule your advisor prepared. It is not final until it is processed, so download and print are not available yet.
                </Alert>
              ) : null}
              <WeeklyTimetable sessions={schedule.sessions} label={`My schedule for ${term}`} />
            </div>
            <aside className="flex flex-col gap-5">
              <NextClassCard sessions={schedule.sessions} />
              <WeekCard sessions={schedule.sessions} />
              {user.role === ROLES.NORMAL_STUDENT ? (
                <Alert
                  icon="swap"
                  title="Prefer other days?"
                  action={
                    <Button size="sm" to="/swap">
                      Compare
                    </Button>
                  }
                >
                  See the groups that take your exact courses.
                </Alert>
              ) : null}
            </aside>
          </div>
        )}
      </div>

      {shown && schedule.processed ? (
        <div className="hidden flex-col gap-3 print:flex">
          {/* The week is wider than it is tall. */}
          <style>{'@page { size: A4 landscape; margin: 12mm; }'}</style>
          <div className="flex items-end justify-between gap-4">
            <div>
              <h1 className="text-section font-semibold text-ink-strong">
                {user.fullName} <span className="font-mono font-medium">{user.studentId}</span>
              </h1>
              <p className="text-small text-ink">
                Weekly schedule, {term}
                {schedule.group ? `, group ${schedule.group}` : ''}
              </p>
            </div>
            <p className="text-caption text-ink">Updated {formatDateTime(schedule.updatedAt)}</p>
          </div>
          <WeeklyTimetable sessions={schedule.sessions} print label={`My schedule for ${term}`} />
          <p className="text-caption text-ink">Lecture: solid border. Tutorial: dashed border. Lab: thick border.</p>
        </div>
      ) : null}
    </>
  )
}

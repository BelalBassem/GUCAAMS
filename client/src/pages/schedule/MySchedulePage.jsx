import { useEffect, useState } from 'react'
import EmptyState from '../../components/EmptyState.jsx'
import JourneyLine from '../../components/JourneyLine.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import ScheduleSlotCard from '../../components/ScheduleSlotCard.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import CalendarSyncCard from './CalendarSyncCard.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { useMySchedule } from '../../hooks/useMySchedule.js'
import { useToast } from '../../hooks/useToast.js'
import { CAMPUS_DIRECTIONS_PATH } from '../../routes/routeConfig.js'
import { downloadMySchedulePdf } from '../../services/scheduleService.js'
import { formatDate, formatDateTime, formatTimeRange, plural } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { ADVISING_STATUS } from '../../utils/statuses.js'
import { SESSION_TYPE_LABELS, nextSession, slotTimes, totalCreditHours, weekSummary } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Schedule' }, { label: 'My Schedule' }]
const NOT_PROCESSED = 'Available once your advising schedule is processed'

function NextClassCard({ sessions, slots, term }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const refresh = () => setNow(new Date())
    const timer = window.setTimeout(refresh, 60_000 - now.getTime() % 60_000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [now])

  const next = nextSession(sessions, now, { slots, term })
  if (!next) return null
  const { session, date, inProgress, following } = next
  const upcoming = inProgress ? nextSession(sessions, now, { slots, term, includeInProgress: false }) : next
  const times = slotTimes(session.slot, slots)
  const room = upcoming?.session.room?.trim()
  const destination = room && room !== 'Location unavailable' ? `${CAMPUS_DIRECTIONS_PATH}?${new URLSearchParams({ destination: room })}` : undefined
  return (
    <Card>
      <Card.Header title={inProgress ? 'In progress' : 'Next class'} actions={<span className="text-caption text-ink-muted">{formatDate(date)}</span>} />
      <Card.Body dense className="flex flex-col gap-3">
        <ScheduleSlotCard session={session} time={formatTimeRange(times.start, times.end)} />
        <p className="text-small text-ink-muted">
          {following ? (
            <>
              Then {SESSION_TYPE_LABELS[following.type]} {following.group ? <span className="font-mono">{following.group} </span> : null}in <span className="font-mono">{following.room}</span> at{' '}
              <span className="font-mono">{slotTimes(following.slot, slots).start}</span>.
            </>
          ) : (
            'Nothing else that day.'
          )}
        </p>
        {upcoming ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" icon="flag" to={destination} disabledReason={destination ? undefined : 'Room unavailable'}>
              Go to next class
            </Button>
            {inProgress && !following ? (
              <span className="text-small text-ink-muted">{upcoming.session.name} · {formatDate(upcoming.date)} at {slotTimes(upcoming.session.slot, slots).start}</span>
            ) : null}
          </div>
        ) : null}
      </Card.Body>
    </Card>
  )
}

// "This week", as facts on the timetable's legend line.
function weekFacts(sessions) {
  const week = weekSummary(sessions)
  return [
    { label: 'Sessions', value: week.sessions, mono: true },
    { label: 'Contact hours', value: `${week.contactHours} h`, mono: true },
    { label: week.daysOff.length > 1 ? 'Days off' : 'Day off', value: week.daysOff.join(', ') || 'None' },
    { label: 'Earliest start', value: week.earliestStart, mono: true },
    { label: 'Latest finish', value: week.latestFinish, mono: true },
  ]
}

function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading your schedule">
      <Skeleton className="h-130 w-full rounded-lg" />
      <Skeleton className="h-44 w-full rounded-lg" />
    </div>
  )
}

// The student's weekly schedule. Normal assignments export immediately;
// advising exports await authoritative processing (reqs 31, 49). The same
// processed schedule can be synced to Google Calendar (116).
export default function MySchedulePage() {
  const { user } = useAuth()
  const toast = useToast()
  const { data: schedule, isPending, error, refetch } = useMySchedule()
  const [downloading, setDownloading] = useState(false)

  const isAdvising = user.role === ROLES.ADVISING_STUDENT
  const simple = useSimpleView()
  // Idea 7: where the advising schedule stands and who acts next (not in Simple view).
  const journey = isAdvising && !simple && user.workflowStatuses?.length > 0
  const term = schedule?.term?.name ?? ''
  const termText = term || 'this term'
  const shown = Boolean(schedule?.available)
  const creditHours = shown ? totalCreditHours(schedule.courses) : null
  const exportable = shown && schedule.exportable
  const lockedReason = shown && !exportable ? (isAdvising ? NOT_PROCESSED : 'This schedule is not available for export') : undefined

  // The browser names a saved PDF after the document title.
  const print = () => {
    if (!exportable) return
    const title = document.title
    document.title = `Schedule ${user.studentId} ${term}`
    const restoreTitle = () => { document.title = title }
    window.addEventListener('afterprint', restoreTitle, { once: true })
    try { window.print() } catch (failure) {
      window.removeEventListener('afterprint', restoreTitle)
      restoreTitle()
      toast.error('Could not print your schedule', { description: failure.message })
    }
  }

  const download = async () => {
    if (!exportable || downloading) return
    setDownloading(true)
    try {
      const blob = await downloadMySchedulePdf()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `schedule-${user.studentId}-${term.replaceAll(' ', '-')}.pdf`
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (failure) {
      toast.error('Could not download your schedule', { description: failure.message })
    } finally { setDownloading(false) }
  }

  return (
    <>
      <div className="flex flex-col gap-5 print:hidden">
        <PageHeader
          breadcrumbs={BREADCRUMBS}
          title="My Schedule"
          badge={schedule?.status ? <StatusBadge status={schedule.status} /> : null}
          meta={
            shown
              ? [
                  term,
                  schedule.group ? (
                    <>
                      Group <span className="font-mono">{schedule.group}</span>{schedule.tutorialNumber != null ? <> / Tutorial <span className="font-mono">{schedule.tutorialNumber}</span></> : null}
                    </>
                  ) : null,
                  creditHours == null ? plural(schedule.courses.length, 'course') : `${plural(schedule.courses.length, 'course')}, ${plural(creditHours, 'credit hour')}`,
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
                <Button variant="primary" icon="download" disabledReason={lockedReason} onClick={download} loading={downloading}>
                  Download PDF
                </Button>
              </>
            ) : null
          }
        />

        {journey ? (
          <Card>
            <Card.Header title="Your schedule's journey" />
            <Card.Body>
              <JourneyLine statuses={user.workflowStatuses} blocking={user.blockingSteps} viewer="student" />
            </Card.Body>
          </Card>
        ) : null}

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
                  ? `Your advisor is still preparing your schedule for ${termText}. It appears here once it is Ready for Student Review.`
                  : `You haven't been assigned to a study group for ${termText} yet. Your schedule appears here as soon as you are.`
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
          <div className="flex min-w-0 flex-col gap-5">
            <div className="flex min-w-0 flex-col gap-3">
              {schedule.status === ADVISING_STATUS.READY_FOR_STUDENT_REVIEW ? (
                <Alert tone="info" icon="eye" title="Ready for your review.">
                  This is the schedule your advisor prepared. It is not final until it is processed, so download and print are not available yet.
                </Alert>
              ) : null}
              <WeeklyTimetable sessions={schedule.sessions} slots={schedule.slots} summary={weekFacts(schedule.sessions)} label={`My schedule for ${term}`} />
            </div>
            <NextClassCard sessions={schedule.sessions} slots={schedule.slots} term={schedule.term} />
            <CalendarSyncCard />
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
          </div>
        )}
      </div>

      {exportable ? (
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
                {schedule.group ? `, group ${schedule.group}` : ''}{schedule.tutorialNumber != null ? `, tutorial ${schedule.tutorialNumber}` : ''}
              </p>
            </div>
            {schedule.updatedAt ? <p className="text-caption text-ink">Updated {formatDateTime(schedule.updatedAt)}</p> : null}
          </div>
          <WeeklyTimetable sessions={schedule.sessions} slots={schedule.slots} print label={`My schedule for ${term}`} />
          <p className="text-caption text-ink">Lecture: solid border. Tutorial: dashed border. Lab: thick border.</p>
        </div>
      ) : null}
    </>
  )
}

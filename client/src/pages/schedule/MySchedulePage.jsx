import { useState } from 'react'
import EmptyState from '../../components/EmptyState.jsx'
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
import { useAuth } from '../../hooks/useAuth.js'
import { useMySchedule } from '../../hooks/useMySchedule.js'
import { useToast } from '../../hooks/useToast.js'
import { downloadMySchedulePdf } from '../../services/scheduleService.js'
import { cn } from '../../utils/cn.js'
import { formatDate, formatDateTime, formatTimeRange, plural } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { ADVISING_STATUS } from '../../utils/statuses.js'
import { SESSION_TYPE_LABELS, nextSession, slotTimes, totalCreditHours, weekSummary } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Schedule' }, { label: 'My Schedule' }]
const NOT_PROCESSED = 'Available once your advising schedule is processed'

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
        <ScheduleSlotCard session={session} time={formatTimeRange(times.start, times.end)} />
        <p className="text-small text-ink-muted">
          {following ? (
            <>
              Then {SESSION_TYPE_LABELS[following.type]} {following.group ? <span className="font-mono">{following.group} </span> : null}in <span className="font-mono">{following.room}</span> at{' '}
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

// The student's weekly schedule. Normal assignments export immediately;
// advising exports await authoritative processing (reqs 31, 49). The same
// processed schedule can be synced to Google Calendar (116).
export default function MySchedulePage() {
  const { user } = useAuth()
  const toast = useToast()
  const { data: schedule, isPending, error, refetch } = useMySchedule()
  const [downloading, setDownloading] = useState(false)

  const isAdvising = user.role === ROLES.ADVISING_STUDENT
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
          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
            <div className="flex min-w-0 flex-col gap-3">
              {schedule.status === ADVISING_STATUS.READY_FOR_STUDENT_REVIEW ? (
                <Alert tone="info" icon="eye" title="Ready for your review.">
                  This is the schedule your advisor prepared. It is not final until it is processed, so download and print are not available yet.
                </Alert>
              ) : null}
              <WeeklyTimetable sessions={schedule.sessions} slots={schedule.slots} label={`My schedule for ${term}`} />
            </div>
            <aside className="flex flex-col gap-5">
              <NextClassCard sessions={schedule.sessions} />
              <WeekCard sessions={schedule.sessions} />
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
            </aside>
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

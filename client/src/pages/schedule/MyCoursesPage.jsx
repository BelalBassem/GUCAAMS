import { useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useMySchedule } from '../../hooks/useMySchedule.js'
import { cn } from '../../utils/cn.js'
import { formatTimeRange, plural } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { COURSE_TYPES } from '../../utils/statuses.js'
import { SESSION_TYPES, SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, dayLabel, slotTimes, totalCreditHours } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Schedule', to: '/schedule' }, { label: 'My Courses' }]
const TYPE_ORDER = [SESSION_TYPES.LECTURE, SESSION_TYPES.TUTORIAL, SESSION_TYPES.LAB]

const courseTypeLabel = (type) => COURSE_TYPES.find((option) => option.value === type)?.label ?? type

// Nothing when the server did not send the course type.
function CourseTypeBadge({ type }) {
  if (!type) return null
  return (
    <Badge tone="outline" dot={false}>
      {courseTypeLabel(type)}
    </Badge>
  )
}

// The selected course: its lecture, tutorial and lab (req 33).
function CourseCard({ course }) {
  return (
    <Card aria-live="polite" aria-label={`${course.code} ${course.name}`}>
      <Card.Header
        actions={
          course.creditHours == null ? undefined : (
            <span className="font-mono text-title font-semibold text-ink-strong">
              {course.creditHours}
              <span className="font-sans text-small font-medium text-ink-muted"> credit hours</span>
            </span>
          )
        }
      >
        <span className="flex items-center gap-2">
          <span className="font-mono text-small text-ink-muted">{course.code}</span>
          <CourseTypeBadge type={course.type} />
        </span>
        <h2 className="text-section font-semibold text-ink-strong">{course.name}</h2>
      </Card.Header>
      <Card.Body className="flex flex-col gap-4">
        {course.instructors ? (
          <>
            <dl>
              <Detail label={course.instructors.length > 1 ? 'Instructors' : 'Instructor'}>{course.instructors.join(', ') || 'Not announced yet'}</Detail>
            </dl>
            <hr className="border-line" />
          </>
        ) : null}
        {course.sessions.length ? (
          course.sessions.map((session) => {
            const times = slotTimes(session.slot)
            return (
              <div key={session.id} className="flex items-start gap-3">
                <div className={cn('flex w-24 shrink-0 flex-col gap-0.5 rounded-md border px-2.5 py-2', SESSION_TYPE_CLASSES[session.type])}>
                  <span className="text-overline font-semibold tracking-wider uppercase">{SESSION_TYPE_LABELS[session.type]}</span>
                  {session.group ? <span className="font-mono text-small font-semibold">{session.group}</span> : null}
                </div>
                <dl className="grid min-w-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4">
                  <Detail label="Day and time">
                    {dayLabel(session.day)}, <span className="font-mono">{formatTimeRange(times.start, times.end)}</span>
                  </Detail>
                  <Detail label="Room" mono>
                    {session.room}
                  </Detail>
                </dl>
              </div>
            )
          })
        ) : (
          <p className="text-small text-ink-muted">No lecture, tutorial or lab has been assigned for this course yet.</p>
        )}
      </Card.Body>
      <Card.Footer>
        <Button size="sm" icon="calendar" to="/schedule">
          Show on My Schedule
        </Button>
      </Card.Footer>
    </Card>
  )
}

// Registered courses with their credit hours and total (req 32); selecting a
// course shows its assigned lecture, tutorial and lab (req 33).
export default function MyCoursesPage() {
  const { user } = useAuth()
  const { data: schedule, isPending, error, refetch } = useMySchedule()
  const [selectedCode, setSelectedCode] = useState(null)

  const term = schedule?.term?.name ?? ''
  const termText = term || 'this term'
  const courses = (schedule?.courses ?? []).map((course) => ({
    ...course,
    sessions: schedule.sessions.filter((session) => session.code === course.code).sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type)),
  }))
  const selected = courses.find((course) => course.code === selectedCode) ?? courses[0]
  const totalHours = totalCreditHours(courses)
  const typed = courses.some((course) => course.type)
  const unavailable = schedule && !schedule.available

  const columns = [
    { key: 'code', header: 'Code', mono: true, width: '104px' },
    { key: 'name', header: 'Course', render: (course) => <span className="font-medium text-ink-strong">{course.name}</span> },
    ...(typed ? [{ key: 'type', header: 'Type', render: (course) => <CourseTypeBadge type={course.type} /> }] : []),
    {
      key: 'sessions',
      header: 'Sessions',
      render: (course) => <span className="text-ink-muted">{course.sessions.map((session) => SESSION_TYPE_LABELS[session.type]).join(' · ') || 'None yet'}</span>,
    },
    { key: 'creditHours', header: 'Credit hours', align: 'right', mono: true, render: (course) => course.creditHours ?? '—' },
    { key: 'open', header: 'Show details', srOnly: true, align: 'right', width: '44px', render: () => <Icon name="chevron-right" className="inline text-line-control" /> },
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="My Courses"
        meta={[term, courses.length ? (totalHours == null ? plural(courses.length, 'course') : `${plural(courses.length, 'course')}, ${plural(totalHours, 'credit hour')}`) : null, courses.length ? 'Select a course to see its lecture, tutorial and lab' : null]}
      />

      {unavailable ? (
        <Card>
          <EmptyState
            icon="book"
            title="No registered courses to show yet"
            description={
              user.role === ROLES.ADVISING_STUDENT
                ? `Your advisor is still preparing your schedule for ${termText}. Your courses appear here once it is Ready for Student Review.`
                : `You haven't been assigned to a study group for ${termText} yet. Your courses appear here as soon as you are.`
            }
            action={
              <Button to="/schedule" icon="calendar">
                Back to My Schedule
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid items-start gap-5 min-[1360px]:grid-cols-[minmax(0,1fr)_400px]">
          <DataTable
            caption={`Registered courses for ${termText}`}
            columns={columns}
            rows={courses}
            rowKey={(course) => course.code}
            loading={isPending}
            skeletonRows={5}
            error={error}
            errorTitle="Couldn't load your courses"
            onRetry={refetch}
            onRowClick={(course) => setSelectedCode(course.code)}
            rowLabel={(course) => `Show details of ${course.code} ${course.name}`}
            selectedKey={selected?.code}
            footer={
              totalHours == null ? undefined : (
                <>
                  <span>Total registered for {termText}</span>
                  <span>
                    <span className="font-mono">{totalHours}</span> credit hours
                  </span>
                </>
              )
            }
          />
          {isPending ? <Skeleton className="h-80 w-full rounded-lg" /> : selected ? <CourseCard course={selected} /> : null}
        </div>
      )}
    </>
  )
}

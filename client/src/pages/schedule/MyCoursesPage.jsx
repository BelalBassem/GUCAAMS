import { useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useMyCourses, useMyCourseTimetable } from '../../hooks/useMySchedule.js'
import { plural } from '../../utils/formatters.js'
import { ROLES } from '../../utils/roles.js'
import { COURSE_TYPES } from '../../utils/statuses.js'
import { SESSION_TYPES, SESSION_TYPE_LABELS, totalCreditHours } from '../../utils/timetable.js'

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

function CourseCard({ course }) {
  const timetable = useMyCourseTimetable(course)
  const sessions = timetable.data?.sessions ?? []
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
        {timetable.isPending ? <LoadingSection shape="card" label="Loading the course timetable…" />
          : timetable.error ? <ErrorState compact title="Couldn’t load the course timetable" error={timetable.error} onRetry={timetable.refetch} />
          : sessions.length ? (
            <WeeklyTimetable mode="course" sessions={sessions} slots={timetable.data.slots}
              highlightIds={sessions.filter((session) => session.isAssigned).map((session) => session.id)}
              label={`${course.code} course timetable`} />
          ) : <p className="text-small text-ink-muted">No slots are available for this course yet.</p>}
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
  const { data: schedule, isPending, error, refetch } = useMyCourses()
  const [selectedId, setSelectedId] = useState(null)

  const term = schedule?.term?.name ?? ''
  const termText = term || 'this term'
  const courses = (schedule?.courses ?? []).map((course) => ({
    ...course,
    sessions: schedule.sessions.filter((session) => session.courseId === course.id).sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.day.localeCompare(b.day) || a.slot - b.slot),
  }))
  const selected = courses.find((course) => course.id === selectedId)
  const totalHours = totalCreditHours(courses)
  const typed = courses.some((course) => course.type)
  const unavailable = schedule && !schedule.available

  const columns = [
    { key: 'code', header: 'Code', mono: true, width: '104px', copy: 'course code' },
    { key: 'name', header: 'Course', render: (course) => <span className="font-medium text-ink-strong">{course.name}</span> },
    ...(typed ? [{ key: 'type', header: 'Type', render: (course) => <CourseTypeBadge type={course.type} /> }] : []),
    {
      key: 'sessions',
      header: 'Sessions',
      render: (course) => <span className="text-ink-muted">{[...new Set(course.sessions.map((session) => SESSION_TYPE_LABELS[session.type]))].join(' · ') || 'None yet'}</span>,
    },
    { key: 'creditHours', header: 'Credit hours', align: 'right', mono: true, render: (course) => course.creditHours ?? '—' },
    { key: 'open', header: 'Show details', srOnly: true, align: 'right', width: '44px', render: () => <Icon name="chevron-right" className="inline text-line-control" /> },
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="My Courses"
        meta={[term, courses.length ? (totalHours == null ? plural(courses.length, 'course') : `${plural(courses.length, 'course')}, ${plural(totalHours, 'credit hour')}`) : null, courses.length ? 'Select a course to see its full timetable and your slots' : null]}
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
        <div className="grid gap-5">
          <DataTable
            caption={`Registered courses for ${termText}`}
            columns={columns}
            rows={courses}
            rowKey={(course) => course.id}
            loading={isPending}
            skeletonRows={5}
            error={error}
            errorTitle="Couldn't load your courses"
            onRetry={refetch}
            onRowClick={(course) => setSelectedId(course.id)}
            rowLabel={(course) => `Show details of ${course.code} ${course.name}`}
            selectedKey={selected?.id}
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
          {isPending ? <Skeleton className="h-80 w-full rounded-lg" /> : selected ? <CourseCard course={selected} /> : courses.length ? <Card><EmptyState compact icon="book" title="Select a course" description="View the weekly timetable with your assigned slots highlighted." /></Card> : null}
        </div>
      )}
    </>
  )
}

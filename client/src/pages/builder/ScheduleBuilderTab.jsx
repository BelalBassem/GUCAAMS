import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useBlocker } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Meter from '../../components/ui/Meter.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { createAdvisingSchedule, getAdvisingSchedule, getCourseOptions, saveScheduleCourses } from '../../services/builderService.js'
import { getRemovalRequests } from '../../services/mandatoryRemovalService.js'
import { getStudentPreferences } from '../../services/preferencesService.js'
import { formatDateTime, plural } from '../../utils/formatters.js'
import { rankedItems } from '../../utils/preferences.js'
import { ROLE_LABELS } from '../../utils/roles.js'
import { ADVISING_STATUS, REQUEST_STATUS, SEASONS } from '../../utils/statuses.js'

const EDITABLE = [ADVISING_STATUS.DRAFT, ADVISING_STATUS.REOPENED]
// Refusals that leave the draft as it was: the edits stay so they can be fixed.
const STALE = ['VERSION_CONFLICT', 'SCHEDULE_LOCKED']

const seasonLabel = (value) => SEASONS.find((season) => season.value === value)?.label ?? value
const sameSet = (a, b) => a.length === b.length && a.every((id) => b.includes(id))
const hoursOf = (courses) => courses.reduce((sum, course) => sum + (course.creditHours ?? 0), 0)

// The latest removal request of each course: { [courseId]: request }
function latestRemovalByCourse(requests = []) {
  const latest = {}
  for (const request of requests) {
    const current = latest[request.course.id]
    if (!current || request.submittedAt > current.submittedAt) latest[request.course.id] = request
  }
  return latest
}

function RemovalBadge({ request }) {
  if (!request) return null
  if (request.status === REQUEST_STATUS.PENDING) return <Badge tone="warning">Removal requested</Badge>
  if (request.status === REQUEST_STATUS.APPROVED) return <Badge tone="success">Removal approved</Badge>
  return <Badge tone="outline">Removal rejected</Badge>
}

// What happened to a row in this editing session, in words.
function DraftState({ selected, saved }) {
  if (selected && saved) return <Badge tone="success">In draft</Badge>
  if (selected) return <Badge tone="warning">Added, not saved</Badge>
  if (saved) return <Badge tone="warning">Removed, not saved</Badge>
  return null
}

function CreditCard({ credit, selectedHours }) {
  const limit = credit.allowed + credit.approvedExtra
  const remaining = limit - selectedHours
  const over = remaining < 0
  return (
    <Card>
      <Card.Header title="Credit hours" actions={credit.approvedExtra > 0 ? <Badge tone="warning">{credit.approvedExtra} extra approved</Badge> : null} />
      <Card.Body dense className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-mono text-title font-semibold text-ink-strong">{selectedHours}</span>
          <span className="text-small text-ink-muted">
            selected of <strong className="font-mono font-semibold text-ink-strong">{limit}</strong> available
          </span>
        </div>
        <Meter value={selectedHours} max={limit} tone={over ? 'danger' : undefined} label={`${selectedHours} of ${limit} credit hours selected`} className="h-2.5" />
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
          <Detail label="Allowed" mono>{credit.allowed}</Detail>
          <Detail label="Approved extra" mono>{credit.approvedExtra}</Detail>
          <Detail label="Selected" mono>{selectedHours}</Detail>
          <Detail label="Remaining" mono><span className={over ? 'text-crimson-ink' : undefined}>{remaining}</span></Detail>
        </dl>
        {credit.bachelorHours > 0 ? <p className="text-caption text-ink-muted">The bachelor-project term adds {plural(credit.bachelorHours, 'hour')}, counted as extra hours.</p> : null}
        {over ? <Alert tone="danger" title="Over the limit.">Remove a course or get extra hours approved before saving.</Alert> : null}
      </Card.Body>
    </Card>
  )
}

function PreferencesCard({ student }) {
  const firstName = student.fullName.split(' ')[0]
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['preferences', 'student', student.id], queryFn: () => getStudentPreferences(student.id), retry: false })
  const items = data ? rankedItems(data.preferences) : []
  return (
    <Card>
      <Card.Header title={`${firstName}'s preferences`} description="Shown for reference; they are not binding." />
      {isPending ? (
        <Card.Body dense className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </Card.Body>
      ) : error ? (
        <ErrorState compact title="Couldn't load preferences" error={error} onRetry={refetch} />
      ) : !data.updatedAt || (!items.length && !data.preferences.note) ? (
        <EmptyState compact icon="sliders" title="None submitted" description={`${firstName} hasn't sent preferences for this term.`} />
      ) : (
        <Card.Body dense className="flex flex-col gap-3">
          <ol className="flex flex-col gap-1.5">
            {items.map((item, index) => (
              <li key={item.key} className="flex items-start gap-2 text-small">
                <span className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-muted font-mono text-caption font-semibold text-ink">{index + 1}</span>
                <span className="text-ink-strong">{item.title}</span>
              </li>
            ))}
          </ol>
          {data.preferences.note ? <p className="border-t border-line pt-3 text-small text-ink">“{data.preferences.note}”</p> : null}
          <p className="text-caption text-ink-muted">Updated {formatDateTime(data.updatedAt)}</p>
        </Card.Body>
      )}
    </Card>
  )
}

function LoadingState() {
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]" aria-busy="true" aria-label="Loading the schedule builder">
      <div className="flex flex-col gap-5">
        <Skeleton className="h-12 w-full rounded-lg" />
        <Skeleton className="h-40 w-full rounded-lg" />
        <Skeleton className="h-72 w-full rounded-lg" />
      </div>
      <div className="flex flex-col gap-5">
        <Skeleton className="h-56 w-full rounded-lg" />
        <Skeleton className="h-40 w-full rounded-lg" />
      </div>
    </div>
  )
}

/**
 * Schedule Builder tab of the student detail hub (reqs 62, 63, 70-74).
 * Advisors and Coordinators build an advising student's schedule for the
 * active term: start a draft, keep the mandatory courses, add eligible
 * courses within the credit hours, save.
 *
 * student: { id, fullName } from the hub.
 */
export default function ScheduleBuilderTab({ student }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const firstName = student.fullName.split(' ')[0]
  const scheduleKey = ['advising-schedule', student.id]

  const scheduleQuery = useQuery({ queryKey: scheduleKey, queryFn: () => getAdvisingSchedule(student.id) })
  const schedule = scheduleQuery.data ?? null
  const optionsQuery = useQuery({
    queryKey: [...scheduleKey, 'course-options', schedule?.id],
    queryFn: () => getCourseOptions(schedule.id),
    enabled: Boolean(schedule),
  })
  const removalsQuery = useQuery({ queryKey: ['removal-requests', 'student', student.id], queryFn: () => getRemovalRequests({ studentId: student.id }), enabled: Boolean(schedule) })

  // Local edits belong to the version they were made on; a newer version
  // (after saving, or someone else's change) starts from what was saved.
  const [edit, setEdit] = useState({ version: null, ids: [] })
  const [saveError, setSaveError] = useState(null)
  const [discarding, setDiscarding] = useState(false)

  const savedIds = schedule ? schedule.courses.map((course) => course.id) : []
  const editing = schedule && edit.version === schedule.version
  const selectedIds = editing ? edit.ids : savedIds
  const dirty = Boolean(editing && !sameSet(edit.ids, savedIds))
  const editable = Boolean(schedule && EDITABLE.includes(schedule.status))

  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (event) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const create = useMutation({
    mutationFn: () => createAdvisingSchedule(student.id),
    onSuccess: (created) => {
      queryClient.setQueryData(scheduleKey, created)
      queryClient.invalidateQueries({ queryKey: ['student', student.id] })
      toast.success('Draft created', { description: `${firstName}'s mandatory courses were added first.` })
    },
    onError: (error) => toast.error("Couldn't create the draft", { description: error.message }),
  })

  const save = useMutation({
    mutationFn: () => saveScheduleCourses(schedule.id, selectedIds, schedule.version),
    onSuccess: (saved) => {
      setSaveError(null)
      queryClient.setQueryData(scheduleKey, saved)
      queryClient.invalidateQueries({ queryKey: [...scheduleKey, 'validation'] })
      queryClient.invalidateQueries({ queryKey: ['student', student.id] })
      toast.success('Draft saved', { description: `Version ${saved.version} · ${plural(saved.courses.length, 'course')}` })
    },
    onError: (error) => {
      setSaveError(error)
      if (STALE.includes(error.code)) queryClient.invalidateQueries({ queryKey: scheduleKey })
    },
  })

  if (scheduleQuery.isPending) return <LoadingState />
  if (scheduleQuery.error) {
    return (
      <Card>
        <ErrorState title={`Couldn't load ${firstName}'s schedule`} error={scheduleQuery.error} onRetry={scheduleQuery.refetch} />
      </Card>
    )
  }

  if (!schedule) {
    return (
      <Card>
        <EmptyState
          icon="calendar"
          title="No schedule started"
          description={`${firstName} has no schedule for this term yet. Starting a draft adds their mandatory courses first; you choose the rest.`}
          action={<Button variant="primary" icon="plus" loading={create.isPending} onClick={() => create.mutate()}>Create draft</Button>}
        />
      </Card>
    )
  }

  const options = optionsQuery.data
  const removals = latestRemovalByCourse(removalsQuery.data)
  // The schedule's own entry first: it knows whether a course came with the bachelor project.
  const allCourses = [...schedule.courses, ...(options?.mandatory ?? []), ...(options?.eligible ?? [])]
  const courseById = (id) => allCourses.find((course) => course.id === id)
  const bachelorCourses = schedule.courses.filter((course) => course.bachelorProject)
  const bachelorIds = bachelorCourses.map((course) => course.id)
  const eligibleRows = (options?.eligible ?? []).filter((course) => !bachelorIds.includes(course.id))
  const selectedRegular = selectedIds.map(courseById).filter((course) => course && !course.bachelorProject)
  const selectedHours = hoursOf(selectedRegular)
  const remaining = schedule.credit.allowed + schedule.credit.approvedExtra - selectedHours

  const setSelected = (ids) => {
    setSaveError(null)
    setEdit({ version: schedule.version, ids })
  }
  const add = (course) => setSelected([...selectedIds, course.id])
  const remove = (course) => setSelected(selectedIds.filter((id) => id !== course.id))

  const eligibleColumns = [
    {
      key: 'course',
      header: 'Course',
      render: (course) => (
        <span className="flex flex-col gap-1 py-2">
          <span className="text-ink-strong"><span className="font-mono font-semibold">{course.code}</span> {course.name}</span>
          <DraftState selected={selectedIds.includes(course.id)} saved={savedIds.includes(course.id)} />
        </span>
      ),
    },
    { key: 'creditHours', header: 'Hours', align: 'right', mono: true },
    { key: 'prerequisites', header: 'Prerequisites', render: (course) => (course.prerequisites.length ? <span className="font-mono">{course.prerequisites.join(', ')}</span> : <span className="text-ink-muted">None</span>) },
    { key: 'seasons', header: 'Offered', render: (course) => course.seasons.map(seasonLabel).join(', ') },
    ...(editable
      ? [{
          key: 'action',
          header: 'Action',
          srOnly: true,
          align: 'right',
          render: (course) => selectedIds.includes(course.id)
            ? <Button size="sm" variant="ghost" icon="x" onClick={() => remove(course)} aria-label={`Remove ${course.code}`}>Remove</Button>
            : <Button size="sm" icon="plus" onClick={() => add(course)} aria-label={`Add ${course.code}`} disabledReason={course.creditHours > remaining ? 'Needs approved extra hours' : undefined}>Add</Button>,
        }]
      : []),
  ]

  const updated = schedule.updatedBy
    ? `Saved by ${schedule.updatedBy.fullName}${schedule.updatedBy.role ? ` (${ROLE_LABELS[schedule.updatedBy.role] ?? schedule.updatedBy.role})` : ''}, ${formatDateTime(schedule.updatedAt)}`
    : 'Not saved yet'
  const staleError = saveError && STALE.includes(saveError.code)

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="flex flex-wrap items-center gap-2.5 text-section font-semibold text-ink-strong">
            Schedule for {schedule.term?.name ?? 'this term'}
            <StatusBadge status={schedule.status} />
          </h2>
          <p className="flex flex-wrap items-center gap-x-2 text-small text-ink-muted">
            <span>Version <span className="font-mono">{schedule.version}</span></span>
            <span aria-hidden="true">·</span>
            <span>{updated}</span>
            {dirty ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-ochre-ink">Unsaved changes</span>
              </>
            ) : null}
          </p>
        </div>
        {editable ? (
          <div className="flex items-center gap-2">
            {dirty ? <Button variant="ghost" onClick={() => setDiscarding(true)} disabled={save.isPending}>Discard changes</Button> : null}
            <Button variant="primary" icon="check" loading={save.isPending} onClick={() => save.mutate()} disabledReason={!dirty ? 'No changes to save' : remaining < 0 ? 'Over the credit-hour limit' : undefined}>
              Save draft
            </Button>
          </div>
        ) : null}
      </div>

      {!editable ? (
        <Alert tone="locked" title={schedule.status === ADVISING_STATUS.PROCESSED ? 'Processed and read-only.' : 'Read-only.'}>
          {schedule.status === ADVISING_STATUS.PROCESSED
            ? `${firstName}'s schedule is final. To change it, it has to be reopened with a reason, which hides it from ${firstName} until it is ready again.`
            : `${firstName} can see this schedule now. Courses can be changed only while it is a draft.`}
        </Alert>
      ) : null}

      {saveError ? (
        <Alert tone="danger" title={staleError ? 'The schedule changed.' : "Couldn't save the draft."}>
          {saveError.message}
          {staleError && dirty ? ' Your unsaved changes were kept below; check them and save again.' : null}
          {staleError && !dirty ? ' The latest version is shown.' : null}
        </Alert>
      ) : null}

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card>
            <Card.Header title="Mandatory courses" description="Taken first and always in the schedule. Only an approved removal request takes one off." />
            {optionsQuery.isPending ? (
              <Card.Body dense><Skeleton className="h-16 w-full" /></Card.Body>
            ) : optionsQuery.error ? (
              <ErrorState compact title="Couldn't load the courses" error={optionsQuery.error} onRetry={optionsQuery.refetch} />
            ) : !options.mandatory.length ? (
              <EmptyState compact icon="check" title="No mandatory courses" description={`${firstName} has no failed or unattended courses to repeat.`} />
            ) : (
              <ul className="divide-y divide-line">
                {options.mandatory.map((course) => (
                  <li key={course.id} className="flex items-center gap-3 bg-ember-50 px-5 py-3">
                    <Icon name="lock" size={16} className="shrink-0 text-ink-muted" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-ink-strong"><span className="font-mono font-semibold">{course.code}</span> {course.name}</span>
                      <span className="text-caption text-ink-muted">{course.mandatoryReason}</span>
                    </span>
                    <RemovalBadge request={removals[course.id]} />
                    <span className="font-mono text-small text-ink">{plural(course.creditHours, 'hour')}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <DataTable
            caption="Eligible courses this term"
            columns={eligibleColumns}
            rows={eligibleRows}
            rowKey={(course) => course.id}
            loading={optionsQuery.isPending}
            error={optionsQuery.error}
            onRetry={optionsQuery.refetch}
            toolbar={
              <>
                <span><strong className="font-medium text-ink-strong">Eligible courses</strong> · passed courses, unmet prerequisites and courses not offered this season are left out</span>
                <span>{plural(selectedRegular.length, 'course')} selected</span>
              </>
            }
            empty={{ icon: 'book', title: 'No other eligible courses', description: `Every course ${firstName} can take this term is mandatory, passed, or blocked.` }}
          />

          {options?.excluded.length ? (
            <details className="group rounded-lg border border-line bg-surface shadow-xs">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3.5 text-body font-medium text-ink-strong">
                <span>Not eligible this term <span className="font-normal text-ink-muted">({options.excluded.length})</span></span>
                <Icon name="chevron-down" size={16} className="text-ink-muted transition-transform duration-150 group-open:rotate-180" />
              </summary>
              <ul className="divide-y divide-line border-t border-line">
                {options.excluded.map((course) => (
                  <li key={course.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-small">
                    <span className="text-ink"><span className="font-mono font-semibold">{course.code}</span> {course.name}</span>
                    <span className="text-ink-muted">{course.reason}</span>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          {bachelorCourses.length ? (
            <Card>
              <Card.Header title="Bachelor project" description="Counted as extra hours." />
              <ul className="divide-y divide-line">
                {bachelorCourses.map((course) => (
                  <li key={course.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-small">
                    <span className="text-ink-strong"><span className="font-mono font-semibold">{course.code}</span> {course.name}</span>
                    <span className="font-mono text-ink">{plural(course.creditHours, 'hour')}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card>
            <Card.Header title="Weekly timetable" description={dirty ? 'Shows the saved draft. Save to update it.' : 'The groups picked so far.'} />
            <Card.Body dense>
              {schedule.sessions.length ? (
                <WeeklyTimetable sessions={schedule.sessions} density="compact" label={`${firstName}'s draft timetable`} />
              ) : (
                <EmptyState compact icon="calendar" title="No groups picked yet" description="Lecture, tutorial and lab groups appear here once they are picked for each course." />
              )}
            </Card.Body>
          </Card>
        </div>

        <aside className="flex flex-col gap-5" aria-label="Credit hours and preferences">
          <CreditCard credit={schedule.credit} selectedHours={selectedHours} />
          <PreferencesCard student={student} />
        </aside>
      </div>

      <ConfirmDialog
        open={discarding}
        onCancel={() => setDiscarding(false)}
        onConfirm={() => {
          setDiscarding(false)
          setSelected(savedIds)
          toast.info('Changes discarded', { description: `Back to version ${schedule.version}.` })
        }}
        title="Discard your changes?"
        description={`The courses go back to version ${schedule.version} as it was saved.`}
        confirmLabel="Discard changes"
        icon="x"
      />

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onCancel={() => blocker.reset?.()}
        onConfirm={() => blocker.proceed?.()}
        title="Leave without saving?"
        description={`Your changes to ${firstName}'s courses haven't been saved. Leaving discards them.`}
        confirmLabel="Leave without saving"
        cancelLabel="Stay"
        icon="alert"
      />
    </div>
  )
}

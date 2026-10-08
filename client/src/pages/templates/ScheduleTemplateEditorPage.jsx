import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getCohortMajors, getTemplate, getTerms, saveTemplate } from '../../services/templateService.js'
import { cn } from '../../utils/cn.js'
import { formatRelative } from '../../utils/formatters.js'
import { INSTRUCTOR_TYPE_FOR } from '../../utils/offerings.js'
import { TEMPLATE_KINDS, templateName } from '../../utils/templates.js'
import { SESSION_TYPES, SESSION_TYPE_LABELS, weekSummary } from '../../utils/timetable.js'
import TemplateSessionDialog from './TemplateSessionDialog.jsx'

const LIST = { label: 'Schedule Templates', to: '/schedule-templates' }

// What a save sends for a session: where it is, and who teaches it.
const signature = (sessions) =>
  sessions
    .map((session) => [session.id, session.day, session.slot, session.weekPattern, session.roomId, session.instructor.userId ?? session.instructor.name].join('|'))
    .sort()
    .join(';')

function Fact({ label, mono = false, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="shrink-0 text-small text-ink-muted">{label}</dt>
      <dd className={cn('text-right text-small font-medium text-ink-strong', mono && 'font-mono')}>{children}</dd>
    </div>
  )
}

// The editor itself. It is remounted (by its key) when a save returns, so its
// state starts from the saved template. `lockedReason` says why nothing can be
// changed: the term is not the active one, the schedules are published, or the
// tutorials and labs were already fitted around these lectures.
function TemplateEditor({ template, termName, major, lockedReason }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [sessions, setSessions] = useState(template.sessions)
  // The session whose dialog is open.
  const [openSession, setOpenSession] = useState(null)

  const name = templateName(template)
  const cohort = `${major ?? 'Major'} semester ${template.semester}`
  const listPath = `/schedule-templates?major=${template.majorId}&semester=${template.semester}`
  const tutorial = template.kind === TEMPLATE_KINDS.TUTORIAL
  // A tutorial group's week is its group's lectures with its own tutorials and labs.
  const all = [...template.lectures, ...sessions]
  const week = weekSummary(all, template.slots)
  const dirty = signature(sessions) !== signature(template.sessions)
  const ownLabel = tutorial ? 'tutorial or lab' : 'lecture'
  const lectureReason = `Lectures belong to the schedule of lecture group ${template.groupNumber}. Open that schedule from the list to change them.`
  const lockOf = (session) => lockedReason ?? (tutorial && session.type === SESSION_TYPES.LECTURE ? lectureReason : undefined)

  const save = useMutation({
    mutationFn: () => saveTemplate(template, sessions),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      queryClient.setQueryData(['schedule-templates', 'detail', template.kind, template.id], data)
      toast.success(`Schedule of ${name} saved`, { description: `${cohort} · ${termName ?? ''}` })
    },
    // The term was switched off since the page loaded: read which one is active now.
    onError: (error) => {
      if (error.code === 'ACTIVE_TERM_REQUIRED') queryClient.invalidateQueries({ queryKey: ['terms'] })
      if (error.code === 'SCHEDULE_PUBLISHED') queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
    },
  })

  const apply = (next) => {
    // What the server refused has just been changed, so its message no longer applies.
    save.reset()
    setSessions((current) => current.map((session) => (session.id === next.id ? next : session)))
    setOpenSession(null)
  }

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Setup' }, { ...LIST, to: listPath }, { label: name }]}
        title={name}
        meta={[termName, cohort, `Last saved ${formatRelative(template.updatedAt)}`]}
        actions={
          <>
            {dirty ? <Badge tone="warning">Unsaved changes</Badge> : null}
            {dirty ? (
              <Button
                variant="ghost"
                disabled={save.isPending}
                onClick={() => {
                  save.reset()
                  setSessions(template.sessions)
                }}
              >
                Discard changes
              </Button>
            ) : (
              <Button variant="ghost" to={listPath}>
                Back to list
              </Button>
            )}
            <Button variant="primary" icon="check" loading={save.isPending} disabledReason={lockedReason ?? (dirty ? undefined : 'There are no changes to save')} onClick={() => save.mutate()}>
              Save changes
            </Button>
          </>
        }
      />

      <div className="grid items-start gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="flex min-w-0 flex-col gap-5">
          <Card>
            <Card.Header title="This schedule" />
            <Card.Body dense className="py-2">
              <dl className="divide-y divide-line">
                <Fact label="Planned seats" mono>
                  {template.plannedStudents} / {template.capacity}
                </Fact>
                {(tutorial ? Object.values(SESSION_TYPES) : [SESSION_TYPES.LECTURE]).map((type) => (
                  <Fact key={type} label={`${SESSION_TYPE_LABELS[type]} sessions`} mono>
                    {all.filter((session) => session.type === type).length}
                  </Fact>
                ))}
                <Fact label={week.daysOff.length > 1 ? 'Days off' : 'Day off'}>{all.length ? week.daysOff.join(', ') || 'None' : 'Not known yet'}</Fact>
                <Fact label="Earliest start" mono>
                  {week.earliestStart ?? 'None'}
                </Fact>
                <Fact label="Latest finish" mono>
                  {week.latestFinish ?? 'None'}
                </Fact>
              </dl>
            </Card.Body>
          </Card>
          <Card>
            <Card.Header title="Changing it" />
            <Card.Body dense className="flex flex-col gap-2 text-small text-ink">
              <p>Select a {ownLabel} session to move it to another day, slot or week, or to change its room or instructor.</p>
              <p className="text-ink-muted">{tutorial ? 'Tutorials and labs can be changed until students are assigned to the cohort.' : 'Lectures can be changed until the tutorials and labs are generated around them.'}</p>
              <p className="text-ink-muted">Sessions can't be added or removed: every course keeps the weekly and alternate-week sessions its hours call for.</p>
              <p className="text-ink-muted">Saving is refused when an instructor, a room or these students would be in two places at once, anywhere in the term.</p>
            </Card.Body>
          </Card>
        </aside>

        <div className="flex min-w-0 flex-col gap-3">
          {save.error ? (
            <Alert tone="danger" title="Couldn't save the schedule.">
              {save.error.message}. Nothing was saved.
            </Alert>
          ) : null}
          {lockedReason ? (
            <Alert tone="locked" icon="info" title="This schedule can only be viewed.">
              {lockedReason}.
            </Alert>
          ) : null}
          <WeeklyTimetable mode="edit" sessions={all} slots={template.slots} label={`Schedule of ${name}, ${cohort}`} onSessionClick={setOpenSession} />
          <p className="text-caption text-ink-muted">
            {tutorial
              ? `The final week of this tutorial group. Its lectures come from the schedule of lecture group ${template.groupNumber} and are changed there.`
              : 'These lectures are shared by every tutorial group of this lecture group.'}
          </p>
        </div>
      </div>

      {openSession ? (
        <TemplateSessionDialog
          key={openSession.id}
          session={openSession}
          lockedReason={lockOf(openSession)}
          others={all.filter((session) => session.id !== openSession.id)}
          slots={template.slots}
          rooms={template.rooms.filter((room) => room.type === openSession.type)}
          instructors={(template.rosters[openSession.offeringId] ?? []).filter((instructor) => instructor.instructorType === INSTRUCTOR_TYPE_FOR[openSession.type])}
          onApply={apply}
          onClose={() => setOpenSession(null)}
        />
      ) : null}
    </>
  )
}

// One generated schedule on the weekly timetable, where its sessions can be
// moved and given another room or instructor (reqs 28, 29).
export default function ScheduleTemplateEditorPage() {
  const { kind, templateId } = useParams()
  const known = Object.values(TEMPLATE_KINDS).includes(kind)
  const { data: template, isPending, error, refetch } = useQuery({
    queryKey: ['schedule-templates', 'detail', kind, templateId],
    queryFn: () => getTemplate(kind, templateId),
    enabled: known,
    retry: false,
  })
  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const majors = useQuery({ queryKey: ['cohort-majors'], queryFn: getCohortMajors })

  if (template) {
    const term = terms.data?.terms.find((item) => item.id === template.termId)
    const activeTerm = terms.data?.terms.find((item) => item.active)
    // Until the terms are read, nothing says the schedule is locked; the server still refuses a save.
    const termReason = !terms.data || term?.active ? undefined : activeTerm ? `Schedules can only be changed in the active term, ${activeTerm.name}` : 'No academic term is active, and an administrator must activate one before schedules can be changed'
    const lockedReason =
      termReason ??
      (template.published
        ? "Students were assigned to this cohort, so its schedules are published and can no longer be changed. To start over, unassign every student and delete the cohort's schedules"
        : template.hasTutorials
          ? "The tutorials and labs of this cohort were generated around these lectures, so the lectures can no longer be changed. To change them, delete the cohort's schedules and generate them again"
          : undefined)
    return (
      <TemplateEditor
        key={template.updatedAt}
        template={template}
        termName={term?.name}
        major={majors.data?.majors.find((major) => major.id === template.majorId)?.code}
        lockedReason={lockedReason}
      />
    )
  }

  const missing = !known || error?.status === 404 || error?.status === 400

  return (
    <>
      <PageHeader breadcrumbs={[{ label: 'Setup' }, LIST, { label: 'Schedule' }]} title="Schedule" />
      {known && isPending ? (
        <div className="grid gap-5 xl:grid-cols-[300px_minmax(0,1fr)]" aria-busy="true" aria-label="Loading the schedule">
          <Skeleton className="h-72 w-full rounded-lg" />
          <Skeleton className="h-130 w-full rounded-lg" />
        </div>
      ) : (
        <Card>
          <ErrorState title={missing ? "This schedule doesn't exist" : "Couldn't load the schedule"} error={error ?? new Error('The link is not one of a lecture schedule or a final schedule.')} onRetry={missing ? undefined : refetch} />
          {missing ? (
            <div className="-mt-6 flex justify-center pb-10">
              <Button to={LIST.to} icon="arrow-left">
                Back to Schedule Templates
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </>
  )
}

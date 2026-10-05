import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router-dom'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getTerms } from '../../services/offeringService.js'
import { getTemplate, saveTemplate } from '../../services/templateService.js'
import { cn } from '../../utils/cn.js'
import { formatRelative, plural } from '../../utils/formatters.js'
import { TEMPLATE_STATUS } from '../../utils/statuses.js'
import { requirementKey, slotOptionLabel, templateName } from '../../utils/templates.js'
import { SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, dayLabel, findClashes, weekSummary } from '../../utils/timetable.js'
import NewTemplateForm from './NewTemplateForm.jsx'
import TemplateSessionDialog from './TemplateSessionDialog.jsx'

const { DRAFT, PUBLISHED } = TEMPLATE_STATUS
const LIST = { label: 'Schedule Templates', to: '/schedule-templates' }

const sessionName = (session) => `${session.code} ${SESSION_TYPE_LABELS[session.type]} ${session.group}`
const joinNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])

function Fact({ label, mono = false, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-small text-ink-muted">{label}</dt>
      <dd className={cn('text-right text-small font-medium text-ink-strong', mono && 'font-mono')}>{children}</dd>
    </div>
  )
}

// One lecture, tutorial or lab that still has to go on the timetable.
function SlotToPlace({ requirement, candidates, chosenId, onChoose, onPlace, onPreview }) {
  const chosen = candidates.find((slot) => slot.id === chosenId)
  return (
    <li
      className={cn('flex flex-col gap-2 rounded-md border p-2.5', SESSION_TYPE_CLASSES[requirement.type])}
      onMouseEnter={() => onPreview(chosen)}
      onMouseLeave={() => onPreview(null)}
      onFocus={() => onPreview(chosen)}
      onBlur={() => onPreview(null)}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="font-mono text-caption font-semibold">{requirement.code}</span>
        <span className="text-overline font-semibold tracking-wider uppercase">{SESSION_TYPE_LABELS[requirement.type]}</span>
      </span>
      <span className="text-small font-medium text-ink-strong">{requirement.name}</span>
      {candidates.length ? (
        <>
          <Select
            size="sm"
            aria-label={`Group for ${requirement.code} ${SESSION_TYPE_LABELS[requirement.type]}`}
            value={chosenId}
            options={candidates.map((slot) => ({ value: slot.id, label: slotOptionLabel(slot) }))}
            onChange={(event) => {
              onChoose(event.target.value)
              onPreview(candidates.find((slot) => slot.id === event.target.value))
            }}
          />
          <Button size="sm" icon="plus" className="self-start" onClick={() => onPlace(chosen)}>
            Place on timetable
          </Button>
        </>
      ) : (
        <span className="text-caption">No group of this type has a room yet. It is set on the course offering.</span>
      )}
    </li>
  )
}

// The editor itself. It is remounted (by its key) when a save returns, so its
// state starts from the saved template.
function TemplateEditor({ template, termName }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const savedIds = template.sessions.map((session) => session.id)
  const [placedIds, setPlacedIds] = useState(savedIds)
  const [choices, setChoices] = useState({})
  const [preview, setPreview] = useState(null)
  const [openSession, setOpenSession] = useState(null)

  const published = template.status === PUBLISHED
  const name = templateName(template)
  const groupNumber = template.group.slice(1)
  const listPath = `/schedule-templates?term=${template.termId}`

  const sessions = template.availableSlots.filter((slot) => placedIds.includes(slot.id))
  const placedKeys = new Set(sessions.map(requirementKey))
  const missing = template.requirements.filter((requirement) => !placedKeys.has(requirementKey(requirement)))
  const clashes = findClashes(sessions)
  const week = weekSummary(sessions)
  const dirty = [...placedIds].sort().join() !== [...savedIds].sort().join()

  const candidatesFor = (item) => template.availableSlots.filter((slot) => requirementKey(slot) === requirementKey(item))
  // Suggest the group's own tutorial and lab first, then the first lecture.
  const chosenFor = (requirement, candidates) =>
    choices[requirementKey(requirement)] ?? (candidates.find((slot) => slot.group.slice(1) === groupNumber) ?? candidates.find((slot) => slot.group === 'L1') ?? candidates[0])?.id

  // A course has one lecture, one tutorial and one lab: placing a slot replaces
  // the one of the same course and type.
  const place = (slot) => {
    setPlacedIds((current) => [...current.filter((id) => requirementKey(template.availableSlots.find((other) => other.id === id) ?? {}) !== requirementKey(slot)), slot.id])
    setPreview(null)
  }
  const remove = (session) => setPlacedIds((current) => current.filter((id) => id !== session.id))

  const blocker = missing.length
    ? `Place the ${plural(missing.length, 'remaining slot')} first`
    : clashes.length
      ? `Resolve the ${plural(clashes.length, 'clash', 'clashes')} first`
      : undefined

  const save = useMutation({
    mutationFn: (status) => saveTemplate(template.id, { slotIds: placedIds, status }),
    onSuccess: (data, status) => {
      queryClient.setQueryData(['schedule-templates', 'detail', template.id], data)
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      toast.success(status === PUBLISHED && !published ? `Template for ${name} published` : status === PUBLISHED ? 'Template saved' : 'Draft saved', { description: termName })
    },
    onError: (error) => toast.error("Couldn't save the template", { description: error.message }),
  })
  const saving = (status) => save.isPending && save.variables === status

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Setup' }, { ...LIST, to: listPath }, { label: `${template.major} · Semester ${template.semester} · ${template.group}` }]}
        title={
          <>
            {template.major} · Semester {template.semester} · Group <span className="font-mono">{template.group}</span>
          </>
        }
        badge={<StatusBadge status={template.status} />}
        meta={[termName, `${sessions.length} of ${template.requiredCount} slots placed`, `Last saved ${formatRelative(template.updatedAt)}`]}
        actions={
          <>
            {dirty ? <Badge tone="warning">Unsaved changes</Badge> : null}
            <Button variant="ghost" to={listPath}>
              Cancel
            </Button>
            {published ? (
              <Button variant="primary" icon="check" loading={saving(PUBLISHED)} disabledReason={blocker ?? (dirty ? undefined : 'There are no changes to save')} onClick={() => save.mutate(PUBLISHED)}>
                Save changes
              </Button>
            ) : (
              <>
                <Button loading={saving(DRAFT)} disabledReason={dirty ? undefined : 'There are no changes to save'} onClick={() => save.mutate(DRAFT)}>
                  Save draft
                </Button>
                <Button variant="primary" loading={saving(PUBLISHED)} disabledReason={blocker} onClick={() => save.mutate(PUBLISHED)}>
                  Publish template
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="grid items-start gap-5 xl:grid-cols-[300px_minmax(0,1fr)]">
        <aside className="flex min-w-0 flex-col gap-5">
          <Card>
            <Card.Header title="Slots to place" actions={<span className="rounded-full bg-surface-muted px-2 font-mono text-caption font-semibold text-ink-strong">{missing.length}</span>} />
            <Card.Body dense className="flex flex-col gap-2.5">
              {missing.length ? (
                <>
                  <p className="text-caption text-ink-muted">From published offerings. Choose a group, then place it; its day and time are fixed by the offering.</p>
                  <ul className="flex flex-col gap-2.5">
                    {missing.map((requirement) => {
                      const candidates = candidatesFor(requirement)
                      const key = requirementKey(requirement)
                      return (
                        <SlotToPlace
                          key={key}
                          requirement={requirement}
                          candidates={candidates}
                          chosenId={chosenFor(requirement, candidates)}
                          onChoose={(id) => setChoices((current) => ({ ...current, [key]: id }))}
                          onPlace={place}
                          onPreview={setPreview}
                        />
                      )
                    })}
                  </ul>
                </>
              ) : (
                <p className="text-small text-ink-muted">Every course has its lecture, tutorial and lab on the timetable. Select a session to switch its group or remove it.</p>
              )}
            </Card.Body>
          </Card>
          <Card>
            <Card.Header title="This week" />
            <Card.Body dense className="py-2">
              <dl className="divide-y divide-line">
                <Fact label="Sessions" mono>
                  {week.sessions}
                </Fact>
                <Fact label={week.daysOff.length > 1 ? 'Days off' : 'Day off'}>{sessions.length ? week.daysOff.join(', ') || 'None' : 'Not known yet'}</Fact>
                <Fact label="Earliest start" mono>
                  {week.earliestStart ?? 'None'}
                </Fact>
                <Fact label="Latest finish" mono>
                  {week.latestFinish ?? 'None'}
                </Fact>
                <Fact label="Students in this group" mono>
                  {template.assignedStudents}
                </Fact>
              </dl>
            </Card.Body>
          </Card>
        </aside>

        <div className="flex min-w-0 flex-col gap-3">
          {clashes.map((clash) => (
            <Alert key={`${clash.day}-${clash.slot}`} tone="danger" title={`Clash on ${dayLabel(clash.day)}, slot ${clash.slot}.`}>
              {joinNames(clash.sessions.map(sessionName))} overlap. Select one of them to switch it to another group.
            </Alert>
          ))}
          {missing.length ? (
            <Alert tone="warning" icon="alert" title={`${plural(missing.length, 'required slot')} ${missing.length === 1 ? 'is' : 'are'} not placed:`}>
              {joinNames(missing.map((requirement) => `${requirement.code} ${SESSION_TYPE_LABELS[requirement.type]}`))}. A template can be published once every course has all its sessions.
            </Alert>
          ) : null}
          {published && template.assignedStudents > 0 ? (
            <Alert tone="info" title={`${plural(template.assignedStudents, 'student')} get their schedule from this template.`}>
              Saved changes reach their schedules straight away.
            </Alert>
          ) : null}
          <WeeklyTimetable
            mode="edit"
            sessions={sessions}
            label={`Template for ${name}`}
            onSessionClick={setOpenSession}
            dropTarget={preview ? { day: preview.day, slot: preview.slot, label: `${sessionName(preview)} goes here` } : undefined}
          />
          <p className="text-caption text-ink-muted">The pill on each session shows the seats left in that group. Select a session to switch it to another group or remove it.</p>
        </div>
      </div>

      {openSession ? (
        <TemplateSessionDialog
          session={openSession}
          alternatives={candidatesFor(openSession)}
          onClose={() => setOpenSession(null)}
          onSwitch={(slot) => {
            place(slot)
            setOpenSession(null)
          }}
          onRemove={() => {
            remove(openSession)
            setOpenSession(null)
          }}
        />
      ) : null}
    </>
  )
}

// Builds or changes a standard schedule template on the weekly timetable,
// from the slots of published offerings (reqs 28, 29). `/schedule-templates/new`
// asks first which group the template is for.
export default function ScheduleTemplateEditorPage() {
  const { templateId } = useParams()
  const { data: template, isPending, error, refetch } = useQuery({
    queryKey: ['schedule-templates', 'detail', templateId],
    queryFn: () => getTemplate(templateId),
    enabled: Boolean(templateId),
    retry: false,
  })
  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })

  if (!templateId) return <NewTemplateForm />

  if (template) return <TemplateEditor key={template.updatedAt} template={template} termName={terms.data?.terms.find((term) => term.id === template.termId)?.name} />

  return (
    <>
      <PageHeader breadcrumbs={[{ label: 'Setup' }, LIST, { label: 'Template' }]} title="Template" />
      {isPending ? (
        <div className="grid gap-5 xl:grid-cols-[300px_minmax(0,1fr)]" aria-busy="true" aria-label="Loading the template">
          <Skeleton className="h-72 w-full rounded-lg" />
          <Skeleton className="h-130 w-full rounded-lg" />
        </div>
      ) : (
        <Card>
          <ErrorState title={error.status === 404 ? "This template doesn't exist" : "Couldn't load the template"} error={error} onRetry={error.status === 404 ? undefined : refetch} />
          {error.status === 404 ? (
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

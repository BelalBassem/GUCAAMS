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
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getTemplate, getTerms, saveTemplate, sessionsOf, unpublishTemplate } from '../../services/templateService.js'
import { cn } from '../../utils/cn.js'
import { formatRelative, plural } from '../../utils/formatters.js'
import { TEMPLATE_STATUS } from '../../utils/statuses.js'
import { requirementKey, slotOptionLabel, templateName } from '../../utils/templates.js'
import { SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, dayLabel, findClashes, weekSummary } from '../../utils/timetable.js'
import NewTemplateForm from './NewTemplateForm.jsx'
import TemplateSessionDialog from './TemplateSessionDialog.jsx'

const { PUBLISHED } = TEMPLATE_STATUS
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
        <span className="text-caption">The course offering has no group of this type yet.</span>
      )}
    </li>
  )
}

// The editor itself. It is remounted (by its key) when a save returns, so its
// state starts from the saved template.
function TemplateEditor({ template, termName }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const savedIds = template.slotIds
  const [placedIds, setPlacedIds] = useState(savedIds)
  const [choices, setChoices] = useState({})
  const [preview, setPreview] = useState(null)
  // The placed group whose dialog is open.
  const [openSlot, setOpenSlot] = useState(null)
  // A published template opens read-only. Editing it keeps it published and
  // moves its students to the new groups when it is saved.
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)

  const published = template.status === PUBLISHED
  const locked = published && !editing
  const students = template.assignedStudents
  const name = templateName(template)
  const listPath = `/schedule-templates?term=${template.termId}`

  const placed = template.availableSlots.filter((slot) => placedIds.includes(slot.id))
  const sessions = sessionsOf(placed)
  const placedKeys = new Set(placed.map(requirementKey))
  const missing = template.requirements.filter((requirement) => !placedKeys.has(requirementKey(requirement)))
  const clashes = findClashes(sessions)
  const week = weekSummary(sessions)
  const dirty = [...placedIds].sort().join() !== [...savedIds].sort().join()

  const candidatesFor = (item) => template.availableSlots.filter((slot) => requirementKey(slot) === requirementKey(item))
  // Suggest the group's own tutorial and lab first, then the first lecture.
  const chosenFor = (requirement, candidates) =>
    choices[requirementKey(requirement)] ?? (candidates.find((slot) => slot.number === template.number) ?? candidates[0])?.id

  // A course has one lecture, one tutorial and one lab: placing a slot replaces
  // the one of the same course and type.
  const place = (slot) => {
    setPlacedIds((current) => [...current.filter((id) => requirementKey(template.availableSlots.find((other) => other.id === id) ?? {}) !== requirementKey(slot)), slot.id])
    setPreview(null)
  }
  const remove = (slot) => setPlacedIds((current) => current.filter((id) => id !== slot.id))

  const blocker = missing.length
    ? `Place the ${plural(missing.length, 'remaining group')} first`
    : clashes.length
      ? `Resolve the ${plural(clashes.length, 'clash', 'clashes')} first`
      : undefined

  const detailKey = ['schedule-templates', 'detail', template.id]
  // 'draft' saves the groups, 'publish' saves and publishes, 'unpublish' turns a
  // published template back into a draft, 'update' saves a published template's
  // groups and moves its students to them.
  const save = useMutation({
    mutationFn: (action) => (action === 'unpublish' ? unpublishTemplate(template.id) : saveTemplate(template, { slotIds: placedIds, publish: action === 'publish' })),
    onSuccess: (data, action) => {
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      if (action === 'update') {
        // The students' schedules and the seats of the groups changed with it.
        queryClient.invalidateQueries({ queryKey: ['schedule'] })
        queryClient.invalidateQueries({ queryKey: ['group-assignments'] })
      }
      queryClient.setQueryData(detailKey, data)
      if (action === 'update') toast.success(`Template for ${name} updated`, { description: data.updatedSchedules ? `${plural(data.updatedSchedules, 'student schedule')} changed with it` : 'No student schedule had to change' })
      else toast.success(action === 'publish' ? `Template for ${name} published` : action === 'unpublish' ? `Template for ${name} unpublished` : 'Draft saved', { description: termName })
    },
    onError: (error, action) => {
      // When publishing is refused the draft has still been saved.
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      // A refused update is explained in the confirmation dialog while it is open.
      if (action === 'update' && confirming) return
      toast.error(action === 'publish' ? "Couldn't publish the template" : action === 'unpublish' ? "Couldn't unpublish the template" : action === 'update' ? "Couldn't update the template" : "Couldn't save the template", { description: error.message })
    },
  })
  const saving = (action) => save.isPending && save.variables === action

  const cancelEditing = () => {
    setPlacedIds(savedIds)
    setChoices({})
    setEditing(false)
  }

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
        meta={[termName, `${placed.length} of ${template.requiredCount} groups placed`, `Last saved ${formatRelative(template.updatedAt)}`]}
        actions={
          <>
            {dirty ? <Badge tone="warning">Unsaved changes</Badge> : null}
            {editing ? (
              <Button variant="ghost" disabled={save.isPending} onClick={cancelEditing}>
                Cancel
              </Button>
            ) : (
              <Button variant="ghost" to={listPath}>
                {published ? 'Back to list' : 'Cancel'}
              </Button>
            )}
            {editing ? (
              <Button
                variant="primary"
                loading={saving('update') && !confirming}
                disabledReason={dirty ? blocker : 'There are no changes to save'}
                onClick={() => {
                  save.reset()
                  if (students > 0) setConfirming(true)
                  else save.mutate('update')
                }}
              >
                Save changes
              </Button>
            ) : published ? (
              <>
                <Button
                  loading={saving('unpublish')}
                  disabledReason={students > 0 ? `${plural(students, 'student')} get their schedule from this template, so it can't be unpublished` : undefined}
                  onClick={() => save.mutate('unpublish')}
                >
                  Unpublish
                </Button>
                <Button variant="primary" icon="edit" disabled={save.isPending} onClick={() => setEditing(true)}>
                  Edit template
                </Button>
              </>
            ) : (
              <>
                <Button loading={saving('draft')} disabledReason={dirty ? undefined : 'There are no changes to save'} onClick={() => save.mutate('draft')}>
                  Save draft
                </Button>
                <Button variant="primary" loading={saving('publish')} disabledReason={blocker} onClick={() => save.mutate('publish')}>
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
            <Card.Header title="Groups to place" actions={<span className="rounded-full bg-surface-muted px-2 font-mono text-caption font-semibold text-ink-strong">{missing.length}</span>} />
            <Card.Body dense className="flex flex-col gap-2.5">
              {missing.length ? (
                <>
                  <p className="text-caption text-ink-muted">From published offerings. Choose a group, then place it; its days and times are fixed by the offering.</p>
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
                <p className="text-small text-ink-muted">Every course has its lecture, tutorial and lab on the timetable.{locked ? '' : ' Select a session to switch its group or remove it.'}</p>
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
          {locked ? (
            <Alert tone="locked" title="This template is published.">
              {students > 0 ? `${plural(students, 'student')} get their schedule from it. Editing it changes their schedules too.` : 'No student gets their schedule from it yet.'}
            </Alert>
          ) : null}
          {editing ? (
            <Alert tone="warning" icon="alert" title="You are editing a published template.">
              {students > 0
                ? `Saving changes the schedule of the ${plural(students, 'student')} in this group straight away, so each group you switch to needs ${plural(students, 'free seat')}.`
                : 'It stays published when you save. No student gets their schedule from it yet.'}{' '}
              Every course must keep its lecture, tutorial and lab.
            </Alert>
          ) : null}
          {!dirty && !missing.length && !clashes.length && !published && template.issues.length ? (
            <Alert tone="warning" icon="alert" title="Not ready to publish.">
              {template.issues.join('; ')}.
            </Alert>
          ) : null}
          {missing.length ? (
            <Alert tone="warning" icon="alert" title={`${plural(missing.length, 'required group')} ${missing.length === 1 ? 'is' : 'are'} not placed:`}>
              {joinNames(missing.map((requirement) => `${requirement.code} ${SESSION_TYPE_LABELS[requirement.type]}`))}. {published ? 'A published template can be saved only while every course has all its sessions.' : 'A template can be published once every course has all its sessions.'}
            </Alert>
          ) : null}
          <WeeklyTimetable
            mode="edit"
            sessions={sessions}
            label={`Template for ${name}`}
            onSessionClick={(session) => setOpenSlot(placed.find((slot) => slot.id === session.groupId))}
            dropTarget={preview?.meetings[0]?.slot ? { day: preview.meetings[0].day, slot: preview.meetings[0].slot, label: `${sessionName(preview)} goes here` } : undefined}
          />
          <p className="text-caption text-ink-muted">The pill on each session shows the seats left in that group.{locked ? ' Select a session to see its details.' : ' Select a session to switch it to another group or remove it.'}</p>
        </div>
      </div>

      {openSlot ? (
        <TemplateSessionDialog
          slot={openSlot}
          alternatives={candidatesFor(openSlot)}
          readOnly={locked}
          onClose={() => setOpenSlot(null)}
          onSwitch={(slot) => {
            place(slot)
            setOpenSlot(null)
          }}
          onRemove={() => {
            remove(openSlot)
            setOpenSlot(null)
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirming}
        tone="default"
        icon="users"
        title={`Change the schedule of ${plural(students, 'student')}?`}
        description={`Saving moves every student in ${name} to the groups now on the timetable. Their schedules change straight away and they are not notified.`}
        confirmLabel="Save changes"
        loading={saving('update')}
        error={save.variables === 'update' ? save.error?.message : undefined}
        onCancel={() => setConfirming(false)}
        onConfirm={() => save.mutate('update')}
      />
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

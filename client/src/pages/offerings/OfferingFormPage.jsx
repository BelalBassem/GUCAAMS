import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getCatalogueCourses } from '../../services/courseService.js'
import { createOffering, getOfferings, getTerms } from '../../services/offeringService.js'
import { cn } from '../../utils/cn.js'
import { hoursSummary, taughtTypes, weeklyHours } from '../../utils/offerings.js'
import { COURSE_TYPES, PUBLICATION_STATUS } from '../../utils/statuses.js'
import { SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, dayLabel, meetingTime, slotsForHours } from '../../utils/timetable.js'
import { plural } from '../../utils/formatters.js'
import EligibleGroupsField from './EligibleGroupsField.jsx'
import InstructorsField from './InstructorsField.jsx'
import SlotDialog from './SlotDialog.jsx'

const FORM_ID = 'offering-form'

const NEXT_STEPS = [
  'The offering is created unpublished, so it stays out of templates and schedules.',
  'On its page you can still change its instructors, eligible groups, rooms, times and capacities.',
  'When it is ready, publish it from the Course Offerings list.',
]

const sameMeeting = (a, b) => a.day === b.day && a.slot === b.slot

// Why a group can't join the others on the form, as { field: message }, or null.
function groupConflict(group, others) {
  if (others.some((other) => other.type === group.type && other.number === group.number)) {
    return { group: `${SESSION_TYPE_LABELS[group.type]} ${group.group} is already on the list. Use another group number.` }
  }
  for (const meeting of group.meetings) {
    const taken = others.find((other) => other.meetings.some((item) => sameMeeting(item, meeting) && item.room.toLowerCase() === meeting.room.toLowerCase()))
    if (taken) return { room: `${meeting.room} is already used by ${SESSION_TYPE_LABELS[taken.type]} ${taken.group} at that day and time. Pick another room or time.` }
  }
  return null
}

const groupsText = (groups) => groups.map((group) => `${group.major} semester ${group.semester}`).join(', ')

function validate(form, course) {
  const errors = {}
  if (!form.termId) errors.termId = 'Choose the academic term this offering belongs to.'
  if (!form.courseId) errors.courseId = 'Choose the catalogue course this offering is for.'
  if (!form.instructors.length) errors.instructors = 'Add at least one instructor.'
  if (!form.eligibleGroups.length) errors.eligibleGroups = 'Tick at least one major and semester that may take this offering.'
  const missing = taughtTypes(course).filter((type) => !form.groups.some((group) => group.type === type))
  if (course && missing.length) errors.groups = `Add at least one ${missing.map((type) => SESSION_TYPE_LABELS[type].toLowerCase()).join(' and one ')} group.`
  return errors
}

// Creates a course offering for a term, together with its lecture, tutorial
// and lab groups (req 22).
export default function OfferingFormPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params] = useSearchParams()
  const [form, setForm] = useState({ termId: params.get('term') ?? '', courseId: '', instructors: [], eligibleGroups: [], groups: [] })
  const [touched, setTouched] = useState({})
  const [serverErrors, setServerErrors] = useState({})
  // The group dialog: { index } of the group being edited (null to add one), and why it was refused.
  const [groupDialog, setGroupDialog] = useState(null)

  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const catalogue = useQuery({ queryKey: ['courses'], queryFn: getCatalogueCourses })
  const termList = terms.data?.terms ?? []
  // Until the administrator picks one, the term is the one they came from, or the active one.
  const termId = form.termId || termList.find((term) => term.active)?.id || ''
  const term = termList.find((item) => item.id === termId)
  const offered = useQuery({ queryKey: ['offerings', termId], queryFn: () => getOfferings(termId), enabled: Boolean(termId) })
  const offeredIds = new Set((offered.data?.offerings ?? []).map((offering) => offering.course.id))
  const courses = catalogue.data?.courses ?? []
  const course = courses.find((item) => item.id === form.courseId)

  const values = { ...form, termId }
  const errors = { ...validate(values, course), ...serverErrors }
  const shown = (field) => (touched[field] ? errors[field] : undefined)
  const listPath = termId ? `/offerings?term=${termId}` : '/offerings'

  const update = (patch) => {
    setForm((current) => ({ ...current, ...patch }))
    // What the server rejected has just been changed, so its message no longer applies.
    setServerErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => !(field in patch))))
  }
  const touch = (field) => setTouched((current) => ({ ...current, [field]: true }))

  const chooseCourse = (id) => {
    const chosen = courses.find((item) => item.id === id)
    // Eligible majors and the groups' weekly slots depend on the course, so both start again
    // from the catalogue: its recommended semesters, and no groups.
    update({ courseId: id, eligibleGroups: chosen?.recommendedSemesters ?? [], groups: [] })
    setTouched((current) => ({ ...current, courseId: true, eligibleGroups: false, groups: false }))
  }

  const saveGroup = (group) => {
    const others = form.groups.filter((_, index) => index !== groupDialog.index)
    const conflict = groupConflict(group, others)
    if (conflict) {
      setGroupDialog({ ...groupDialog, error: { message: Object.values(conflict)[0], fieldErrors: conflict } })
      return
    }
    update({ groups: groupDialog.index === null ? [...form.groups, group] : form.groups.map((item, index) => (index === groupDialog.index ? group : item)) })
    touch('groups')
    setGroupDialog(null)
  }

  const creation = useMutation({
    mutationFn: createOffering,
    onSuccess: (offering) => {
      queryClient.invalidateQueries({ queryKey: ['offerings'] })
      toast.success(`${offering.course.code} offering created`, { description: 'It is unpublished until you publish it.' })
      navigate(`/offerings/${offering.id}`)
    },
    onError: (error) => {
      setServerErrors(error.fieldErrors ?? {})
      setTouched((current) => ({ ...current, ...Object.fromEntries(Object.keys(error.fieldErrors ?? {}).map((field) => [field, true])) }))
    },
  })

  const submit = (event) => {
    event.preventDefault()
    setTouched({ termId: true, courseId: true, instructors: true, eligibleGroups: true, groups: true })
    if (Object.keys(validate(values, course)).length) return
    creation.mutate(values)
  }

  const header = (actions) => <PageHeader back={{ label: 'Course Offerings', to: listPath }} title="Add offering" meta={[term?.name, 'A catalogue course offered in one term']} actions={actions} />
  const loadError = terms.error ?? catalogue.error

  if (terms.isPending || catalogue.isPending) {
    return (
      <>
        {header(null)}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]" aria-busy="true" aria-label="Loading the form">
          <Skeleton className="h-120 w-full rounded-lg" />
          <Skeleton className="h-64 w-full rounded-lg" />
        </div>
      </>
    )
  }

  if (loadError) {
    return (
      <>
        {header(null)}
        <Card>
          <ErrorState title="Couldn't load the terms and the course catalogue" error={loadError} onRetry={() => (terms.error ? terms.refetch() : catalogue.refetch())} />
        </Card>
      </>
    )
  }

  return (
    <>
      {header(
        <>
          <Button variant="ghost" to={listPath}>
            Cancel
          </Button>
          <Button variant="primary" icon="check" type="submit" form={FORM_ID} loading={creation.isPending}>
            Create offering
          </Button>
        </>,
      )}

      {creation.error && !Object.keys(creation.error.fieldErrors ?? {}).length ? (
        <Alert tone="danger" title="Couldn't create the offering.">
          {creation.error.message}
        </Alert>
      ) : null}

      <form id={FORM_ID} noValidate onSubmit={submit} className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <Card.Header title="Offering" description="Fields marked * are required." />
          <Card.Body className="flex flex-col gap-5">
            <div className="grid gap-5 md:grid-cols-[220px_minmax(0,1fr)]">
              <Field label="Academic term" required error={shown('termId')}>
                {(props) => (
                  <Select
                    {...props}
                    placeholder="Choose a term"
                    value={termId}
                    options={termList.map((item) => ({ value: item.id, label: item.active ? `${item.name} (active)` : item.name }))}
                    onChange={(event) => update({ termId: event.target.value })}
                    onBlur={() => touch('termId')}
                  />
                )}
              </Field>
              <Field label="Course" required error={shown('courseId')} help="From the course catalogue. A course already offered in this term can't be chosen again.">
                {(props) => (
                  <Select
                    {...props}
                    placeholder="Choose a course"
                    value={form.courseId}
                    options={courses.map((item) => ({
                      value: item.id,
                      label: offeredIds.has(item.id) ? `${item.code} · ${item.name} (already offered)` : `${item.code} · ${item.name}`,
                      disabled: offeredIds.has(item.id),
                    }))}
                    onChange={(event) => chooseCourse(event.target.value)}
                    onBlur={() => touch('courseId')}
                  />
                )}
              </Field>
            </div>
            <InstructorsField
              value={form.instructors}
              error={shown('instructors')}
              onBlur={() => touch('instructors')}
              onChange={(instructors) => {
                update({ instructors })
                touch('instructors')
              }}
            />
            {course ? (
              <EligibleGroupsField
                majors={course.majors}
                value={form.eligibleGroups}
                error={shown('eligibleGroups')}
                onChange={(eligibleGroups) => {
                  update({ eligibleGroups })
                  touch('eligibleGroups')
                }}
              />
            ) : null}
          </Card.Body>
        </Card>

        <Card className="xl:col-start-1">
          <Card.Header
            title="Lecture, tutorial and lab groups"
            description={course ? `${course.code} needs at least one group for each part it is taught in.` : 'Choose a course first; its weekly hours decide which groups it needs.'}
            actions={
              <Button size="sm" icon="plus" disabledReason={course ? undefined : 'Choose a course first'} onClick={() => setGroupDialog({ index: null })}>
                Add group
              </Button>
            }
          />
          <Card.Body className="flex flex-col gap-4">
            {course ? (
              <ul className="flex flex-wrap gap-x-5 gap-y-1 text-small text-ink-muted">
                {taughtTypes(course).map((type) => (
                  <li key={type} className="flex items-center gap-2">
                    <i aria-hidden="true" className={cn('size-3 rounded-[3px] border', SESSION_TYPE_CLASSES[type])} />
                    {SESSION_TYPE_LABELS[type]}: {plural(slotsForHours(weeklyHours(course, type)), 'slot')} a week for each group
                  </li>
                ))}
              </ul>
            ) : null}
            {form.groups.length ? (
              <ul className="divide-y divide-line rounded-md border border-line">
                {form.groups.map((group, index) => (
                  <li key={`${group.type}-${group.number}`} className="flex items-center gap-3 py-2 pr-1.5 pl-3">
                    <i aria-hidden="true" className={cn('size-3 shrink-0 rounded-[3px] border', SESSION_TYPE_CLASSES[group.type])} />
                    <span className="w-24 shrink-0 text-small text-ink">{SESSION_TYPE_LABELS[group.type]}</span>
                    <span className="w-10 shrink-0 font-mono text-small font-semibold text-ink-strong">{group.group}</span>
                    <span className="flex min-w-0 flex-1 flex-col text-small text-ink">
                      {group.meetings.map((meeting, at) => (
                        <span key={at}>
                          {dayLabel(meeting.day)} <span className="font-mono">{meetingTime(meeting)}</span> · <span className="font-mono">{meeting.room}</span>
                        </span>
                      ))}
                    </span>
                    <span className="shrink-0 font-mono text-small text-ink-muted">{plural(group.capacity, 'seat')}</span>
                    <Button variant="ghost" size="sm" icon="edit" iconOnly aria-label={`Edit ${SESSION_TYPE_LABELS[group.type]} ${group.group}`} onClick={() => setGroupDialog({ index })} />
                    <Button
                      variant="ghost"
                      size="sm"
                      icon="trash"
                      iconOnly
                      aria-label={`Remove ${SESSION_TYPE_LABELS[group.type]} ${group.group}`}
                      onClick={() => update({ groups: form.groups.filter((_, at) => at !== index) })}
                    />
                  </li>
                ))}
              </ul>
            ) : null}
            {shown('groups') ? (
              <Alert tone="danger">{shown('groups')}</Alert>
            ) : !form.groups.length && course ? (
              <p className="text-small text-ink-muted">No groups yet. Add each group with its day, time, room and capacity.</p>
            ) : null}
          </Card.Body>
        </Card>

        <aside className="flex min-w-0 flex-col gap-5 xl:col-start-2 xl:row-span-2 xl:row-start-1">
          <Card aria-live="polite">
            <Card.Header title="Selected course" actions={course ? <StatusBadge status={PUBLICATION_STATUS.UNPUBLISHED} /> : null} />
            <Card.Body>
              {course ? (
                <dl className="grid grid-cols-2 gap-4">
                  <Detail label="Code" mono>
                    {course.code}
                  </Detail>
                  <Detail label="Weekly hours">{hoursSummary(course)}</Detail>
                  <Detail label="Name" className="col-span-2">
                    {course.name}
                  </Detail>
                  <Detail label="Type">{COURSE_TYPES.find((type) => type.value === course.type)?.label ?? course.type}</Detail>
                  <Detail label="Term">{term?.name ?? 'Not chosen'}</Detail>
                  <Detail label="Recommended for" className="col-span-2">
                    {groupsText(course.recommendedSemesters)}
                  </Detail>
                </dl>
              ) : (
                <p className="text-small text-ink-muted">Choose a course to see its weekly hours, type and the semesters the catalogue recommends it for.</p>
              )}
            </Card.Body>
          </Card>
          <Card>
            <Card.Header title="What happens next" />
            <Card.Body>
              <ol className="flex flex-col gap-3">
                {NEXT_STEPS.map((step, index) => (
                  <li key={step} className="flex gap-3 text-small text-ink">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-surface-muted font-mono text-overline font-semibold text-ink-strong">{index + 1}</span>
                    {step}
                  </li>
                ))}
              </ol>
            </Card.Body>
          </Card>
        </aside>
      </form>

      {groupDialog ? (
        <SlotDialog
          key={groupDialog.index ?? 'new'}
          course={course}
          slot={groupDialog.index === null ? null : form.groups[groupDialog.index]}
          types={taughtTypes(course)}
          error={groupDialog.error}
          onSave={saveGroup}
          onClose={() => setGroupDialog(null)}
        />
      ) : null}
    </>
  )
}

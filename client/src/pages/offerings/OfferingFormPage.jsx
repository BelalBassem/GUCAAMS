import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getCatalogueCourses, getMajors } from '../../services/courseService.js'
import { createOffering, getInstructorAccounts, getOfferings, getTerms } from '../../services/offeringService.js'
import { cn } from '../../utils/cn.js'
import { INSTRUCTOR_TYPE_FOR, hoursSummary, instructorsOfType, taughtTypes, weeklyHours } from '../../utils/offerings.js'
import { COURSE_TYPES, PUBLICATION_STATUS } from '../../utils/statuses.js'
import { SESSION_TYPE_CLASSES, SESSION_TYPE_LABELS, sessionsText } from '../../utils/timetable.js'
import InstructorsField from './InstructorsField.jsx'

const FORM_ID = 'offering-form'

const NEXT_STEPS = [
  'The offering is created unpublished, so it is left out when schedules are generated.',
  'Its instructors can be changed on the offering page while it is unpublished.',
  'Publish it before the coordinator generates the schedules of its major and semester. Days, rooms and groups are set there, not here.',
]

const groupsText = (groups) => groups.map((group) => `${group.major} semester ${group.semester}`).join(', ')

function validate(form) {
  const errors = {}
  if (!form.termId) errors.termId = 'Choose the academic term this offering belongs to.'
  if (!form.courseId) errors.courseId = 'Choose the catalogue course this offering is for.'
  if (!form.instructors.length) errors.instructors = 'Add at least one instructor.'
  return errors
}

// Creates a course offering for a term (req 22): a catalogue course and the
// accounts that teach its lectures, tutorials and labs.
export default function OfferingFormPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params] = useSearchParams()
  const [form, setForm] = useState({ termId: params.get('term') ?? '', courseId: params.get('course') ?? '', instructors: [], electiveBlock: '' })
  const [touched, setTouched] = useState({})
  const [serverErrors, setServerErrors] = useState({})

  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const catalogue = useQuery({ queryKey: ['courses'], queryFn: getCatalogueCourses })
  const accounts = useQuery({ queryKey: ['instructor-accounts'], queryFn: getInstructorAccounts })
  const termList = terms.data?.terms ?? []
  // Until the administrator picks one, the term is the one they came from, or the active one.
  const termId = form.termId || termList.find((term) => term.active)?.id || ''
  const term = termList.find((item) => item.id === termId)
  const offered = useQuery({ queryKey: ['offerings', termId], queryFn: () => getOfferings(termId), enabled: Boolean(termId) })
  const offeredIds = new Set((offered.data?.offerings ?? []).map((offering) => offering.course.id))
  const courses = catalogue.data?.courses ?? []
  const course = courses.find((item) => item.id === form.courseId)
  const majors = useQuery({ queryKey: ['majors'], queryFn: getMajors, enabled: course?.type === 'ELECTIVE' })
  const relevantMajors = majors.data?.majors.filter((major) => course?.majors.some((item) => item.id === major.id)) ?? course?.majors ?? []
  const blockCount = Math.max(0, ...relevantMajors.flatMap((major) => (major.requiredElectivesBySemester ?? []).map((entry) => entry.count)))

  const values = { ...form, termId }
  const errors = { ...validate(values), ...(course?.type === 'ELECTIVE' && !form.electiveBlock ? { electiveBlock: 'Choose an elective block.' } : {}), ...serverErrors }
  const shown = (field) => (touched[field] ? errors[field] : undefined)
  const listPath = termId ? `/offerings?term=${termId}` : '/offerings'

  const update = (patch) => {
    setForm((current) => ({ ...current, ...patch }))
    // What the server rejected has just been changed, so its message no longer applies.
    setServerErrors((current) => Object.fromEntries(Object.entries(current).filter(([field]) => !(field in patch))))
  }
  const touch = (field) => setTouched((current) => ({ ...current, [field]: true }))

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
    setTouched({ termId: true, courseId: true, instructors: true, electiveBlock: true })
    if (Object.keys(errors).length) return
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
                    onChange={(event) => {
                      update({ courseId: event.target.value, electiveBlock: '' })
                      touch('courseId')
                    }}
                    onBlur={() => touch('courseId')}
                  />
                )}
              </Field>
            </div>
            {course?.type === 'ELECTIVE' ? <Field label="Elective choice block" required error={majors.error?.message ?? shown('electiveBlock')} help={blockCount ? 'Students choose one course from each block.' : majors.isPending ? 'Loading the major’s elective requirements…' : 'Configure elective requirements for this course’s majors in the catalogue first.'}>{(props) => <Select {...props} placeholder={majors.isPending && !blockCount ? 'Loading blocks…' : 'Choose a block'} value={form.electiveBlock} options={Array.from({ length: blockCount }, (_, index) => ({ value: index + 1, label: `Block ${index + 1}` }))} onChange={(event) => update({ electiveBlock: event.target.value })} onBlur={() => touch('electiveBlock')} />}</Field> : null}
            <InstructorsField
              value={form.instructors}
              accounts={accounts.data ?? []}
              loading={accounts.isPending}
              error={accounts.error ? `Couldn't load the accounts: ${accounts.error.message}` : shown('instructors')}
              onBlur={() => touch('instructors')}
              onChange={(instructors) => {
                update({ instructors })
                touch('instructors')
              }}
            />
          </Card.Body>
        </Card>

        <Card className="xl:col-start-1">
          <Card.Header title="Who the schedule needs" description={course ? `Generating a schedule for ${course.code} needs an instructor in each of these categories.` : 'Choose a course first; its weekly hours decide which categories it needs.'} />
          <Card.Body>
            {course ? (
              <ul className="divide-y divide-line rounded-md border border-line">
                {taughtTypes(course).map((type) => {
                  const category = INSTRUCTOR_TYPE_FOR[type]
                  const names = instructorsOfType(form.instructors, category).map((instructor) => instructor.name)
                  return (
                    <li key={type} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                      <i aria-hidden="true" className={cn('size-3 shrink-0 rounded-[3px] border', SESSION_TYPE_CLASSES[type])} />
                      <span className="w-20 shrink-0 text-small font-medium text-ink-strong">{SESSION_TYPE_LABELS[type]}</span>
                      <span className="min-w-0 flex-1 text-small text-ink-muted">
                        {weeklyHours(course, type)} h a week: {sessionsText(weeklyHours(course, type))} for each group
                      </span>
                      {names.length ? (
                        <Badge tone="success">
                          {category}: {names.join(', ')}
                        </Badge>
                      ) : (
                        <Badge tone="warning">Needs a {category}</Badge>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-small text-ink-muted">A lecture needs a Lecturer, a tutorial a TA Tutorial and a lab a TA Lab.</p>
            )}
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

    </>
  )
}

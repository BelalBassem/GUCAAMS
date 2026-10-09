import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useOfferingSeasons } from '../../hooks/useOfferingSeasons.js'
import { useToast } from '../../hooks/useToast.js'
import { createCourse, deleteCourse, getCatalogueCourses, getMajors, updateCourse } from '../../services/courseService.js'
import { cn } from '../../utils/cn.js'
import { COURSE_TYPES } from '../../utils/statuses.js'

// Shared with the catalogue list and the offering form.
const QUERY_KEY = ['courses']
const FORM_ID = 'course-form'
const BACK = { label: 'Course Catalogue', to: '/catalogue' }
const HOURS = [
  { key: 'lectureHours', label: 'Lecture hours' },
  { key: 'tutorialHours', label: 'Tutorial hours' },
  { key: 'labHours', label: 'Lab hours' },
]
const MAX_HOURS = 10
const MAX_SEMESTER = 10
// Letters then 3 or 4 digits: CSEN501, AS102, CHEMP102, HUMA1001.
const CODE_PATTERN = /^[A-Z]{2,6}\d{3,4}[A-Z]?$/

// Codes are stored without spaces, so "csen 501" and "CSEN501" are one course.
const normalCode = (code) => code.replace(/\s+/g, '').toUpperCase()

const EMPTY_FORM = { code: '', name: '', lectureHours: '', tutorialHours: '', labHours: '', type: '', semesters: {}, prerequisiteIds: [] }

function formFromCourse(course) {
  return {
    code: course.code,
    name: course.name,
    lectureHours: String(course.lectureHours),
    tutorialHours: String(course.tutorialHours),
    labHours: String(course.labHours),
    type: course.type,
    // { majorId: '5' } for every major the course belongs to.
    semesters: Object.fromEntries(course.recommendedSemesters.map((entry) => [entry.majorId, String(entry.semester)])),
    prerequisiteIds: course.prerequisites.map((p) => p.id),
  }
}

const isWhole = (value) => /^\d+$/.test(value)

// Inline checks before anything is sent. Returns { field: 'message' }.
function validate(form) {
  const errors = {}
  const code = normalCode(form.code)
  if (!code) errors.code = 'Enter the course code.'
  else if (!CODE_PATTERN.test(code)) errors.code = 'Use 2 to 6 letters, then 3 or 4 digits, for example CSEN501 or HUMA1001.'
  if (!form.name.trim()) errors.name = 'Enter the course name.'
  for (const { key } of HOURS) {
    if (form[key] === '') errors[key] = 'Enter a whole number, 0 if there are none.'
    else if (!isWhole(form[key]) || Number(form[key]) > MAX_HOURS) errors[key] = `Enter a whole number from 0 to ${MAX_HOURS}.`
  }
  if (!errors.lectureHours && !errors.tutorialHours && !errors.labHours && HOURS.every(({ key }) => Number(form[key]) === 0)) {
    errors.lectureHours = 'At least one of lecture, tutorial or lab hours must be more than 0.'
  }
  if (!form.type) errors.type = 'Choose the course type.'
  const majorIds = Object.keys(form.semesters)
  if (majorIds.length === 0) errors.majors = 'Choose at least one major.'
  for (const majorId of majorIds) {
    const semester = form.semesters[majorId]
    if (!isWhole(semester) || Number(semester) < 1 || Number(semester) > MAX_SEMESTER) errors[`semester-${majorId}`] = `Enter a semester from 1 to ${MAX_SEMESTER}.`
  }
  return errors
}

function LoadingForm({ title }) {
  return (
    <>
      <PageHeader back={BACK} title={title} />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" aria-busy="true" aria-label="Loading the course">
        <Skeleton className="h-96 w-full rounded-lg" />
        <Skeleton className="h-72 w-full rounded-lg" />
      </div>
    </>
  )
}

function CourseForm({ course, majors, catalogue }) {
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const editing = Boolean(course)
  const [form, setForm] = useState(() => (course ? formFromCourse(course) : EMPTY_FORM))
  const [touched, setTouched] = useState({})
  const [prerequisiteSearch, setPrerequisiteSearch] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const { seasonsOf } = useOfferingSeasons()
  const seasons = course ? seasonsOf(course.id) : []
  // Credit hours are the sum of the three weekly hours.
  const creditHours = HOURS.reduce((sum, { key }) => sum + (isWhole(form[key]) ? Number(form[key]) : 0), 0)

  const save = useMutation({
    mutationFn: (values) => (editing ? updateCourse(course.id, values) : createCourse(values)),
    onSuccess: ({ course: saved }) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      // Offerings show the course's code and name.
      queryClient.invalidateQueries({ queryKey: ['offerings'] })
      toast.success(editing ? 'Course saved' : 'Course added', { description: `${saved.code} ${saved.name}` })
      navigate('/catalogue')
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteCourse(course.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      // Offerings show the course's code and name.
      queryClient.invalidateQueries({ queryKey: ['offerings'] })
      toast.success('Course deleted', { description: `${course.code} ${course.name}` })
      navigate('/catalogue')
    },
  })

  const errors = validate(form)
  const shown = (field) => (touched[field] ? errors[field] : undefined)
  const blur = (field) => () => setTouched((current) => ({ ...current, [field]: true }))
  const update = (changes) => {
    setForm((current) => ({ ...current, ...changes }))
    save.reset()
  }
  const change = (field) => (event) => update({ [field]: event.target.value })

  const toggleMajor = (majorId, checked) => {
    const semesters = { ...form.semesters }
    if (checked) semesters[majorId] = ''
    else delete semesters[majorId]
    update({ semesters })
    setTouched((current) => ({ ...current, majors: true }))
  }
  const setSemester = (majorId) => (event) => update({ semesters: { ...form.semesters, [majorId]: event.target.value } })

  const togglePrerequisite = (id, checked) =>
    update({ prerequisiteIds: checked ? [...form.prerequisiteIds, id] : form.prerequisiteIds.filter((existing) => existing !== id) })

  const submit = (event) => {
    event.preventDefault()
    setTouched({
      code: true,
      name: true,
      lectureHours: true,
      tutorialHours: true,
      labHours: true,
      type: true,
      majors: true,
      ...Object.fromEntries(Object.keys(form.semesters).map((majorId) => [`semester-${majorId}`, true])),
    })
    if (Object.keys(errors).length > 0) return
    save.mutate({
      code: normalCode(form.code),
      name: form.name.trim(),
      lectureHours: Number(form.lectureHours),
      tutorialHours: Number(form.tutorialHours),
      labHours: Number(form.labHours),
      type: form.type,
      recommendedSemesters: Object.entries(form.semesters).map(([majorId, semester]) => ({ majorId, semester: Number(semester) })),
      prerequisiteIds: form.prerequisiteIds,
    })
  }

  // A course can't require itself; the chosen ones stay on top of the list.
  const needle = prerequisiteSearch.trim().toLowerCase()
  const candidates = catalogue
    .filter((c) => c.id !== course?.id)
    .filter((c) => form.prerequisiteIds.includes(c.id) || !needle || `${c.code} ${c.name}`.toLowerCase().includes(needle))
    .sort((a, b) => Number(form.prerequisiteIds.includes(b.id)) - Number(form.prerequisiteIds.includes(a.id)) || a.code.localeCompare(b.code))
  const duplicateCode = save.error?.status === 409
  const title = editing ? `Edit ${course.code}` : 'Add course'

  return (
    <>
      <PageHeader
        back={BACK}
        title={title}
        meta={[editing ? course.name : 'A new course in the catalogue', 'Fields marked * are required']}
        actions={
          <>
            <Button to="/catalogue" disabled={save.isPending}>
              Cancel
            </Button>
            {editing ? (
              <Button
                variant="danger-quiet"
                icon="trash"
                disabled={save.isPending}
                onClick={() => {
                  remove.reset()
                  setConfirmingDelete(true)
                }}
              >
                Delete course
              </Button>
            ) : null}
            <Button variant="primary" icon="check" type="submit" form={FORM_ID} loading={save.isPending}>
              {editing ? 'Save course' : 'Add course'}
            </Button>
          </>
        }
      />

      {save.error && !duplicateCode ? (
        <Alert tone="danger" title={editing ? "Couldn't save the course." : "Couldn't add the course."}>
          {save.error.message}
        </Alert>
      ) : null}

      <form id={FORM_ID} noValidate onSubmit={submit} className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <Card.Header title="Course details" description="Code, name, type, hours and season." />
          <Card.Body className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
              <Field label="Code" required error={shown('code') ?? (duplicateCode ? save.error.message : undefined)}>
                {(props) => <Input {...props} mono placeholder="CSEN501" value={form.code} onChange={change('code')} onBlur={blur('code')} />}
              </Field>
              <Field label="Name" required error={shown('name')}>
                {(props) => <Input {...props} placeholder="Data Base I" value={form.name} onChange={change('name')} onBlur={blur('name')} />}
              </Field>
            </div>
            <Field label="Course type" required help="Electives and humanities use the same catalogue." error={shown('type')}>
              {(props) => <Select {...props} placeholder="Choose a type" options={COURSE_TYPES} value={form.type} onChange={change('type')} onBlur={blur('type')} />}
            </Field>
            {form.type === 'ELECTIVE' ? <Alert tone="info" title="Elective choice blocks are set per term">
              Assign this course to a choice block in Course Offerings when adding or editing its term offering. The coordinator sets the block’s lecture and tutorial times under Schedule Templates → Electives.
              <div className="mt-2"><Button size="sm" to={course ? `/offerings/new?course=${course.id}` : '/offerings'}>Open Course Offerings</Button></div>
            </Alert> : null}
            <div className="grid gap-4 sm:grid-cols-3">
              {HOURS.map(({ key, label }) => (
                <Field key={key} label={label} required error={shown(key)}>
                  {(props) => <Input {...props} mono inputMode="numeric" maxLength={2} placeholder="0" value={form[key]} onChange={change(key)} onBlur={blur(key)} />}
                </Field>
              ))}
            </div>
            <dl className="grid gap-4 rounded-md border border-line bg-surface-sunken px-3.5 py-3 sm:grid-cols-2">
              <Detail label="Credit hours" mono>
                {creditHours}
              </Detail>
              <Detail label="Offering season">
                {seasons.length ? seasons.map((season) => season.label).join(', ') : <span className="text-ink-muted">Not offered in any term yet</span>}
              </Detail>
            </dl>
            <p className="text-small text-ink-muted">
              Credit hours are the lecture, tutorial and lab hours added together; a course needs at least one. The offering season comes from the terms the course is offered in, on the Course Offerings page.
            </p>
          </Card.Body>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <Card.Header title="Faculty, majors and recommended semester" description="Tick each major that takes the course, then its semester." />
            <Card.Body className="flex flex-col gap-3">
              {majors.map((major) => {
                const checked = major.id in form.semesters
                const field = `semester-${major.id}`
                return (
                  <div key={major.id} className={cn('flex flex-wrap items-start justify-between gap-3 rounded-md border px-3.5 py-3', checked ? 'border-line-control' : 'border-line')}>
                    <Checkbox checked={checked} onChange={(event) => toggleMajor(major.id, event.target.checked)}>
                      {major.name} <span className="text-ink-muted">({[major.code, major.faculty].filter(Boolean).join(', ')})</span>
                    </Checkbox>
                    {checked ? (
                      <Field label="Recommended semester" required error={shown(field)} className="w-44">
                        {(props) => <Input {...props} size="sm" mono inputMode="numeric" maxLength={2} placeholder="1-10" value={form.semesters[major.id]} onChange={setSemester(major.id)} onBlur={blur(field)} />}
                      </Field>
                    ) : null}
                  </div>
                )
              })}
              {shown('majors') ? (
                <p role="alert" className="text-small text-crimson-ink">
                  {errors.majors}
                </p>
              ) : null}
            </Card.Body>
          </Card>

          <Card>
            <Card.Header title="Prerequisites" description={form.prerequisiteIds.length ? `${form.prerequisiteIds.length} chosen` : 'Optional. Courses a student must pass first.'} />
            <Card.Body className="flex flex-col gap-3">
              <Input icon="search" size="sm" aria-label="Search courses" placeholder="Search by code or name" value={prerequisiteSearch} onChange={(event) => setPrerequisiteSearch(event.target.value)} />
              {candidates.length ? (
                <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
                  {candidates.map((c) => (
                    <li key={c.id} className="rounded-md px-2 py-1.5 hover:bg-surface-sunken">
                      <Checkbox checked={form.prerequisiteIds.includes(c.id)} onChange={(event) => togglePrerequisite(c.id, event.target.checked)}>
                        <span className="font-mono">{c.code}</span> {c.name}
                      </Checkbox>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-small text-ink-muted">{needle ? 'No course matches this search.' : 'No other courses in the catalogue yet.'}</p>
              )}
            </Card.Body>
          </Card>
        </div>
      </form>

      {editing ? (
        <ConfirmDialog
          open={confirmingDelete}
          tone="danger"
          icon="trash"
          title={`Delete ${course.code} ${course.name}?`}
          description="It is removed from the catalogue and can no longer be offered. Past offerings and student records that use it are kept."
          confirmLabel="Delete course"
          loading={remove.isPending}
          error={remove.error ? `Couldn't delete the course. ${remove.error.message}` : undefined}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={() => remove.mutate()}
        />
      ) : null}
    </>
  )
}

// Course form (reqs 18-21): add a course at /catalogue/new, or edit and delete
// one at /catalogue/:courseId. Cancel returns to the catalogue.
export default function CourseFormPage() {
  const { courseId } = useParams()
  const catalogue = useQuery({ queryKey: QUERY_KEY, queryFn: getCatalogueCourses })
  const majors = useQuery({ queryKey: ['majors'], queryFn: getMajors })
  const title = courseId ? 'Edit course' : 'Add course'

  if (catalogue.isPending || majors.isPending) return <LoadingForm title={title} />

  if (catalogue.error || majors.error) {
    return (
      <>
        <PageHeader back={BACK} title={title} />
        <Card>
          <ErrorState
            title="Couldn't load the catalogue"
            error={catalogue.error ?? majors.error}
            onRetry={() => (catalogue.error ? catalogue.refetch() : majors.refetch())}
          />
        </Card>
      </>
    )
  }

  const courses = catalogue.data.courses
  const course = courseId ? courses.find((c) => c.id === courseId) : null

  if (courseId && !course) {
    return (
      <>
        <PageHeader back={BACK} title="Course not found" />
        <Card>
          <EmptyState
            icon="book"
            title="This course is not in the catalogue"
            description="It may have been deleted, or the link is wrong."
            action={
              <Button size="sm" to="/catalogue">
                Back to the catalogue
              </Button>
            }
          />
        </Card>
      </>
    )
  }

  // A new key resets the form when moving between courses.
  return <CourseForm key={course?.id ?? 'new'} course={course} majors={majors.data.majors} catalogue={courses} />
}

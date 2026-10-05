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
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { cn } from '../../utils/cn.js'
import { COURSE_TYPES } from '../../utils/statuses.js'

// ---------------------------------------------------------------------------
// TEMPORARY MOCK - replace this whole block with the shared service.
// The backend has GET /courses, GET /majors, POST /courses, PATCH /courses/:id
// and DELETE /courses/:id (Belal). getCatalogueCourses and getMajors exist in
// courseService.js (without prerequisites); createCourse, updateCourse and
// deleteCourse do not (frontend: Omar). Once they exist, delete this block,
// import them from '../../services/courseService.js', and change QUERY_KEY to
// ['courses']. Nothing else changes.
//
// createCourse(values) / updateCourse(id, values), values in the page's shape:
//   { code, name, lectureHours, tutorialHours, labHours, type, recommendedSemesters: [{ majorId, semester }], prerequisiteIds }
// The service sends the server's shape:
//   { code, name, lectureHours, tutorialHours, labHours, courseType, majors: [majorId],
//     recommendedSemesters: [{ major: majorId, semester }], prerequisites: [courseId] }
// Errors: 400 with the reason (for example "A course cannot be its own prerequisite");
//         409 "A course with this code already exists".
// The offering season is not a catalogue field: the team removed it on 5 Oct 2026,
// and an offering takes its season from its term.
//
// Shares the 'mock.catalogue' sessionStorage key with the catalogue list and the import.
// ---------------------------------------------------------------------------
const MOCK_KEY = 'mock.catalogue'
const MOCK_MAJORS = [
  { id: 'major-csen', name: 'Computer Science and Engineering', code: 'CSEN' },
  { id: 'major-dmet', name: 'Digital Media Engineering and Technology', code: 'DMET' },
]
// The same seed as the catalogue list's mock.
const MOCK_ROWS = [
  ['CSEN102', 'Introduction to Computer Science', 2, 2, 2, 'CORE', { CSEN: 1, DMET: 1 }, []],
  ['MATH103', 'Maths', 4, 4, 0, 'CORE', { CSEN: 1, DMET: 1 }, []],
  ['CSEN202', 'Introduction to Computer Programming', 2, 2, 2, 'CORE', { CSEN: 2, DMET: 2 }, ['CSEN102']],
  ['MATH203', 'Mathematics I', 4, 4, 0, 'CORE', { CSEN: 2, DMET: 2 }, ['MATH103']],
  ['CSEN301', 'Data Structures and Algorithms', 2, 2, 2, 'CORE', { CSEN: 3, DMET: 3 }, ['CSEN102', 'CSEN202']],
  ['CSEN401', 'Computer Programming Lab', 2, 0, 2, 'CORE', { CSEN: 4, DMET: 4 }, ['CSEN202', 'CSEN301']],
  ['CSEN501', 'Data Base I', 2, 2, 2, 'CORE', { CSEN: 5, DMET: 5 }, []],
  ['CSEN502', 'Theory of Computation', 4, 2, 0, 'CORE', { CSEN: 5 }, ['CSEN202']],
  ['DMET502', 'Computer Graphics', 2, 2, 2, 'CORE', { CSEN: 7, DMET: 5 }, ['CSEN202', 'CSEN301']],
  ['CSEN603', 'Software Engineering', 2, 0, 2, 'CORE', { CSEN: 6 }, []],
  ['CSEN604', 'Data Bases II', 2, 0, 2, 'CORE', { CSEN: 6 }, ['CSEN501']],
  ['DMET601', 'Web Technologies and Usability', 2, 0, 2, 'CORE', { DMET: 6 }, ['CSEN202']],
  ['CSEN710', 'Machine Learning', 2, 2, 0, 'ELECTIVE', { CSEN: 8, DMET: 8 }, ['CSEN301']],
  ['HUMA601', 'Research Paper Writing', 2, 0, 0, 'HUMA', { CSEN: 6, DMET: 6 }, []],
]

function seedCatalogue() {
  const courses = MOCK_ROWS.map(([code, name, lectureHours, tutorialHours, labHours, type, semesters]) => {
    const majors = MOCK_MAJORS.filter((major) => semesters[major.code])
    return {
      id: `course-${code}`,
      code,
      name,
      lectureHours,
      tutorialHours,
      labHours,
      type,
      majors,
      recommendedSemesters: majors.map((major) => ({ majorId: major.id, major: major.code, majorName: major.name, semester: semesters[major.code] })),
      prerequisiteIds: [],
    }
  })
  MOCK_ROWS.forEach(([, , , , , , , prerequisites], index) => {
    courses[index].prerequisiteIds = prerequisites.map((code) => `course-${code}`)
  })
  return courses
}

function loadMock() {
  try {
    const stored = sessionStorage.getItem(MOCK_KEY)
    if (stored) return JSON.parse(stored)
  } catch {
    // Storage unavailable: fall back to the seed.
  }
  return seedCatalogue()
}

function saveMock(list) {
  try {
    sessionStorage.setItem(MOCK_KEY, JSON.stringify(list))
  } catch {
    // Storage unavailable: the change lasts until the next read.
  }
}

const wait = (data) => new Promise((resolve) => setTimeout(() => resolve(structuredClone(data)), 350))
const refuse = (message, status) =>
  new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error(message), { status, fieldErrors: {} })), 350))

function withPrerequisites(course, list) {
  const { prerequisiteIds, ...rest } = course
  return { ...rest, prerequisites: prerequisiteIds.map((id) => list.find((c) => c.id === id)).filter(Boolean).map(({ id, code, name }) => ({ id, code, name })) }
}

function getCatalogueCourses() {
  const list = loadMock()
  return wait({ courses: list.map((course) => withPrerequisites(course, list)).sort((a, b) => a.code.localeCompare(b.code)) })
}

function getMajors() {
  return wait({ majors: MOCK_MAJORS })
}

function toStored(id, values) {
  const recommendedSemesters = values.recommendedSemesters.map(({ majorId, semester }) => {
    const major = MOCK_MAJORS.find((m) => m.id === majorId)
    return { majorId, major: major.code, majorName: major.name, semester }
  })
  return {
    id,
    code: values.code,
    name: values.name,
    lectureHours: values.lectureHours,
    tutorialHours: values.tutorialHours,
    labHours: values.labHours,
    type: values.type,
    majors: MOCK_MAJORS.filter((major) => recommendedSemesters.some((entry) => entry.majorId === major.id)),
    recommendedSemesters,
    prerequisiteIds: values.prerequisiteIds,
  }
}

function createCourse(values) {
  const list = loadMock()
  if (list.some((course) => course.code === values.code)) return refuse('A course with this code already exists', 409)
  const course = toStored(`course-${values.code}-${Date.now()}`, values)
  saveMock([...list, course])
  return wait({ course: withPrerequisites(course, [...list, course]) })
}

function updateCourse(id, values) {
  const list = loadMock()
  if (list.some((course) => course.id !== id && course.code === values.code)) return refuse('A course with this code already exists', 409)
  if (values.prerequisiteIds.includes(id)) return refuse('A course cannot be its own prerequisite', 400)
  const next = list.map((course) => (course.id === id ? toStored(id, values) : course))
  saveMock(next)
  return wait({ course: withPrerequisites(next.find((course) => course.id === id), next) })
}

function deleteCourse(id) {
  const list = loadMock()
  const dependents = list.filter((course) => course.prerequisiteIds.includes(id))
  if (dependents.length) {
    return refuse(`It is a prerequisite of ${dependents.map((course) => course.code).join(', ')}. Remove it from those courses first.`, 409)
  }
  saveMock(list.filter((course) => course.id !== id))
  return wait(null)
}
// --------------------------- end of temporary mock ---------------------------

const QUERY_KEY = ['mock', 'catalogue']
const FORM_ID = 'course-form'
const BACK = { label: 'Course Catalogue', to: '/catalogue' }
const HOURS = [
  { key: 'lectureHours', label: 'Lecture hours' },
  { key: 'tutorialHours', label: 'Tutorial hours' },
  { key: 'labHours', label: 'Lab hours' },
]
const MAX_HOURS = 10
const MAX_SEMESTER = 10
const CODE_PATTERN = /^[A-Z]{2,6} ?\d{3}[A-Z]?$/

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
  const code = form.code.trim().toUpperCase()
  if (!code) errors.code = 'Enter the course code.'
  else if (!CODE_PATTERN.test(code)) errors.code = 'Use the letters of the code, then 3 digits, for example CSEN501.'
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

  const save = useMutation({
    mutationFn: (values) => (editing ? updateCourse(course.id, values) : createCourse(values)),
    onSuccess: ({ course: saved }) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      toast.success(editing ? 'Course saved' : 'Course added', { description: `${saved.code} ${saved.name}` })
      navigate('/catalogue')
    },
  })
  const remove = useMutation({
    mutationFn: () => deleteCourse(course.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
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
      code: form.code.trim().toUpperCase(),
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
          <Card.Header title="Course details" description="Code, name, type and weekly hours." />
          <Card.Body className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
              <Field label="Code" required error={shown('code') ?? (duplicateCode ? `${save.error.message}. Use a different code, or edit the existing course.` : undefined)}>
                {(props) => <Input {...props} mono placeholder="CSEN501" value={form.code} onChange={change('code')} onBlur={blur('code')} />}
              </Field>
              <Field label="Name" required error={shown('name')}>
                {(props) => <Input {...props} placeholder="Data Base I" value={form.name} onChange={change('name')} onBlur={blur('name')} />}
              </Field>
            </div>
            <Field label="Course type" required help="Electives and humanities use the same catalogue." error={shown('type')}>
              {(props) => <Select {...props} placeholder="Choose a type" options={COURSE_TYPES} value={form.type} onChange={change('type')} onBlur={blur('type')} />}
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              {HOURS.map(({ key, label }) => (
                <Field key={key} label={label} required error={shown(key)}>
                  {(props) => <Input {...props} mono inputMode="numeric" maxLength={2} placeholder="0" value={form[key]} onChange={change(key)} onBlur={blur(key)} />}
                </Field>
              ))}
            </div>
            <p className="text-small text-ink-muted">Weekly contact hours. A course needs at least one lecture, tutorial or lab hour.</p>
          </Card.Body>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <Card.Header title="Majors and recommended semester" description="Tick each major that takes the course, then its semester." />
            <Card.Body className="flex flex-col gap-3">
              {majors.map((major) => {
                const checked = major.id in form.semesters
                const field = `semester-${major.id}`
                return (
                  <div key={major.id} className={cn('flex flex-wrap items-start justify-between gap-3 rounded-md border px-3.5 py-3', checked ? 'border-line-control' : 'border-line')}>
                    <Checkbox checked={checked} onChange={(event) => toggleMajor(major.id, event.target.checked)}>
                      {major.name} <span className="text-ink-muted">({major.code})</span>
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
  const majors = useQuery({ queryKey: ['mock', 'majors'], queryFn: getMajors })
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

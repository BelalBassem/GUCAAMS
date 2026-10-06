import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { useToast } from '../../hooks/useToast.js'
import { plural } from '../../utils/formatters.js'
import { COURSE_TYPES } from '../../utils/statuses.js'

// ---------------------------------------------------------------------------
// TEMPORARY MOCK - replace this whole block with the shared service.
// The backend has GET /courses, GET /majors and DELETE /courses/:id (Belal).
// getCatalogueCourses and getMajors already exist in courseService.js, but they
// leave out prerequisites, and deleteCourse does not exist (frontend: Omar).
// Once they exist, delete this block, import getCatalogueCourses, getMajors and
// deleteCourse from '../../services/courseService.js', and change QUERY_KEY to
// ['courses']. Nothing else changes.
//
// Course shape this page expects (getCatalogueCourses plus prerequisites):
//   { id, code, name, lectureHours, tutorialHours, labHours, type ('CORE' | 'ELECTIVE' | 'HUMA'),
//     majors: [{ id, name, code }], recommendedSemesters: [{ majorId, major (code), majorName, semester }],
//     prerequisites: [{ id, code, name }] }
// DELETE /courses/:id -> 204 (the course is archived); errors carry the server's reason.
//
// The catalogue is kept in sessionStorage under one key shared with the course
// form and the CSV import, so all three agree while they are mocked.
// ---------------------------------------------------------------------------
const MOCK_KEY = 'mock.catalogue'
const MOCK_MAJORS = [
  { id: 'major-csen', name: 'Computer Science and Engineering', code: 'CSEN' },
  { id: 'major-dmet', name: 'Digital Media Engineering and Technology', code: 'DMET' },
]
// code, name, lecture, tutorial, lab hours, type, recommended semester per major code, prerequisite codes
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

// Stored courses keep prerequisite ids; the page receives { id, code, name }.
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

function deleteCourse(id) {
  const list = loadMock()
  // Proposed refusal, so the page can show a server reason; the server does not refuse yet.
  const dependents = list.filter((course) => course.prerequisiteIds.includes(id))
  if (dependents.length) {
    return refuse(`It is a prerequisite of ${dependents.map((course) => course.code).join(', ')}. Remove it from those courses first.`, 409)
  }
  saveMock(list.filter((course) => course.id !== id))
  return wait(null)
}
// --------------------------- end of temporary mock ---------------------------

const QUERY_KEY = ['mock', 'catalogue']
const BREADCRUMBS = [{ label: 'Academics' }, { label: 'Course Catalogue' }]
const PAGE_SIZE = 10
const TYPE_LABELS = Object.fromEntries(COURSE_TYPES.map((type) => [type.value, type.label]))
const SEMESTER_OPTIONS = Array.from({ length: 10 }, (_, index) => ({ value: String(index + 1), label: `Semester ${index + 1}` }))

const totalHours = (course) => course.lectureHours + course.tutorialHours + course.labHours
const semestersText = (course) => course.recommendedSemesters.map((entry) => `${entry.major} ${entry.semester}`).join(' · ')

const SORTERS = {
  code: (a, b) => a.code.localeCompare(b.code),
  name: (a, b) => a.name.localeCompare(b.name),
  hours: (a, b) => totalHours(a) - totalHours(b),
}

// Read-only details of one course, with Edit and Delete.
function CourseDetails({ course, onClose, onDelete }) {
  const navigate = useNavigate()
  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={`${course.code} ${course.name}`}
      description={`${TYPE_LABELS[course.type] ?? course.type} course`}
      footer={
        <>
          <Button variant="danger-quiet" icon="trash" className="mr-auto" onClick={onDelete}>
            Delete course
          </Button>
          <Button onClick={onClose}>Close</Button>
          <Button variant="primary" icon="edit" onClick={() => navigate(`/catalogue/${course.id}`)}>
            Edit course
          </Button>
        </>
      }
    >
      <dl className="grid gap-5 sm:grid-cols-3">
        <Detail label="Course code" mono>
          {course.code}
        </Detail>
        <Detail label="Course type">{TYPE_LABELS[course.type] ?? course.type}</Detail>
        <Detail label="Weekly hours" mono>
          {course.lectureHours} lecture · {course.tutorialHours} tutorial · {course.labHours} lab
        </Detail>
        <Detail label="Majors and recommended semester" className="sm:col-span-3">
          <ul className="flex flex-col gap-1">
            {course.recommendedSemesters.map((entry) => (
              <li key={entry.majorId}>
                {entry.majorName} <span className="text-ink-muted">({entry.major})</span>: semester <span className="font-mono">{entry.semester}</span>
              </li>
            ))}
          </ul>
        </Detail>
        <Detail label="Prerequisites" className="sm:col-span-3">
          {course.prerequisites.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {course.prerequisites.map((prerequisite) => (
                <li key={prerequisite.id}>
                  <Badge tone="outline" dot={false}>
                    <span className="font-mono">{prerequisite.code}</span> {prerequisite.name}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-ink-muted">None</span>
          )}
        </Detail>
      </dl>
    </Modal>
  )
}

// Course Catalogue (reqs 18-21): every course with search and filters, its
// details, links to add, edit and import, and delete with confirmation.
export default function CataloguePage() {
  const toast = useToast()
  const queryClient = useQueryClient()
  // Search, filters and page live in the URL, so Back from the form returns here unchanged.
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState({ key: 'code', direction: 'asc' })
  const [viewing, setViewing] = useState(null)
  const [deleting, setDeleting] = useState(null)

  const { data, isPending, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: getCatalogueCourses })
  const majors = useQuery({ queryKey: ['mock', 'majors'], queryFn: getMajors })

  const remove = useMutation({
    mutationFn: (course) => deleteCourse(course.id),
    onSuccess: (_, course) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      setDeleting(null)
      setViewing(null)
      toast.success('Course deleted', { description: `${course.code} ${course.name}` })
    },
    // A refusal is explained inside the dialog.
  })

  const setParam = (key, value) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(key, value)
        else next.delete(key)
        if (key !== 'page') next.delete('page')
        return next
      },
      { replace: true },
    )

  const search = params.get('q') ?? ''
  const values = { type: params.get('type') ?? '', major: params.get('major') ?? '', semester: params.get('semester') ?? '' }
  const all = data?.courses ?? []
  const needle = search.trim().toLowerCase()
  const matching = all
    .filter((course) => !needle || `${course.code} ${course.name}`.toLowerCase().includes(needle))
    .filter((course) => !values.type || course.type === values.type)
    .filter((course) => !values.major || course.majors.some((major) => major.id === values.major))
    .filter((course) => !values.semester || course.recommendedSemesters.some((entry) => String(entry.semester) === values.semester && (!values.major || entry.majorId === values.major)))
    .sort((a, b) => SORTERS[sort.key](a, b) * (sort.direction === 'asc' ? 1 : -1))
  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const filtered = Boolean(needle || values.type || values.major || values.semester)

  const filters = [
    { key: 'type', label: 'Type', options: COURSE_TYPES },
    { key: 'major', label: 'Major', options: (majors.data?.majors ?? []).map((major) => ({ value: major.id, label: major.code })) },
    { key: 'semester', label: 'Recommended semester', options: SEMESTER_OPTIONS },
  ]

  const clearFilters = () => setParams({}, { replace: true })

  const openDelete = (course) => {
    remove.reset()
    setDeleting(course)
  }

  const columns = [
    { key: 'code', header: 'Code', sortable: true, mono: true, width: '120px', render: (course) => <span className="font-medium text-ink-strong">{course.code}</span> },
    { key: 'name', header: 'Name', sortable: true, render: (course) => <span className="text-ink-strong">{course.name}</span> },
    {
      key: 'hours',
      header: 'Hours (lec / tut / lab)',
      sortable: true,
      mono: true,
      width: '170px',
      render: (course) => `${course.lectureHours} / ${course.tutorialHours} / ${course.labHours}`,
    },
    {
      key: 'type',
      header: 'Type',
      width: '110px',
      render: (course) => (
        <Badge tone="outline" dot={false}>
          {TYPE_LABELS[course.type] ?? course.type}
        </Badge>
      ),
    },
    { key: 'semesters', header: 'Major and semester', mono: true, render: semestersText },
    {
      key: 'prerequisites',
      header: 'Prerequisites',
      mono: true,
      render: (course) => (course.prerequisites.length ? course.prerequisites.map((p) => p.code).join(', ') : <span className="font-sans text-ink-muted">None</span>),
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      width: '170px',
      render: (course) => (
        // The row itself opens the details; these buttons must not.
        <span className="inline-flex gap-1.5" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <Button size="sm" icon="edit" to={`/catalogue/${course.id}`}>
            Edit
          </Button>
          <Button size="sm" variant="danger-quiet" icon="trash" iconOnly aria-label={`Delete ${course.code}`} onClick={() => openDelete(course)} />
        </span>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Course Catalogue"
        meta={[data ? plural(all.length, 'course') : null, 'Electives use the same catalogue']}
        actions={
          <>
            <Button icon="upload" to="/catalogue/import">
              Import CSV
            </Button>
            <Button variant="primary" icon="plus" to="/catalogue/new">
              Add course
            </Button>
          </>
        }
      />

      <FilterBar
        search={{ value: search, onChange: (text) => setParam('q', text), placeholder: 'Search by code or name' }}
        filters={filters}
        values={values}
        onChange={setParam}
        onClear={clearFilters}
      />

      <DataTable
        caption="Course catalogue"
        columns={columns}
        rows={rows}
        loading={isPending}
        error={error}
        errorTitle="Couldn't load the course catalogue"
        onRetry={refetch}
        skeletonRows={8}
        sort={sort}
        onSortChange={setSort}
        page={page}
        pageSize={PAGE_SIZE}
        total={matching.length}
        onPageChange={(next) => setParam('page', next > 1 ? String(next) : '')}
        onRowClick={setViewing}
        rowLabel={(course) => `Open ${course.code} ${course.name}`}
        empty={
          filtered
            ? {
                title: 'No courses match these filters',
                description: 'Try removing a filter or changing the search.',
                action: (
                  <Button size="sm" icon="x" onClick={clearFilters}>
                    Clear all filters
                  </Button>
                ),
              }
            : {
                icon: 'book',
                title: 'The catalogue is empty',
                description: 'Add courses one by one, or import many at once from a CSV file.',
                action: (
                  <Button size="sm" icon="plus" to="/catalogue/new">
                    Add course
                  </Button>
                ),
              }
        }
      />

      {viewing && !deleting ? <CourseDetails course={viewing} onClose={() => setViewing(null)} onDelete={() => openDelete(viewing)} /> : null}

      <ConfirmDialog
        open={Boolean(deleting)}
        tone="danger"
        icon="trash"
        title={deleting ? `Delete ${deleting.code} ${deleting.name}?` : ''}
        description="It is removed from the catalogue and can no longer be offered. Past offerings and student records that use it are kept."
        confirmLabel="Delete course"
        loading={remove.isPending}
        error={remove.error ? `Couldn't delete the course. ${remove.error.message}` : undefined}
        onCancel={() => setDeleting(null)}
        onConfirm={() => remove.mutate(deleting)}
      />
    </>
  )
}

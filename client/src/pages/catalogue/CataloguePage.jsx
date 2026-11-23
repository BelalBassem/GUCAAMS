import ElectiveRequirementsEditor from './ElectiveRequirementsEditor.jsx'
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
import { useOfferingSeasons } from '../../hooks/useOfferingSeasons.js'
import { useToast } from '../../hooks/useToast.js'
import { deleteCourse, getCatalogueCourses, getMajors } from '../../services/courseService.js'
import { plural } from '../../utils/formatters.js'
import { COURSE_TYPES, TERM_SEASONS } from '../../utils/statuses.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

// Shared with the course form and the offering form.
const QUERY_KEY = ['courses']
const BREADCRUMBS = [{ label: 'Academics' }, { label: 'Course Catalogue' }]
const TYPE_LABELS = Object.fromEntries(COURSE_TYPES.map((type) => [type.value, type.label]))
const SEMESTER_OPTIONS = Array.from({ length: 10 }, (_, index) => ({ value: String(index + 1), label: `Semester ${index + 1}` }))

// Credit hours are the sum of the weekly lecture, tutorial and lab hours.
const creditHours = (course) => course.lectureHours + course.tutorialHours + course.labHours
const semestersText = (course) => course.recommendedSemesters.map((entry) => `${entry.major} ${entry.semester}`).join(' · ')

const SORTERS = {
  code: (a, b) => a.code.localeCompare(b.code),
  name: (a, b) => a.name.localeCompare(b.name),
  hours: (a, b) => creditHours(a) - creditHours(b),
}

// Read-only details of one course, with Edit and Delete.
function CourseDetails({ course, seasons, onClose, onDelete }) {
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
        <Detail label="Credit hours" mono>
          {creditHours(course)}
        </Detail>
        <Detail label="Weekly hours" mono className="sm:col-span-2">
          {course.lectureHours} lecture · {course.tutorialHours} tutorial · {course.labHours} lab
        </Detail>
        <Detail label="Offering season">
          {seasons.length ? seasons.map((season) => season.label).join(', ') : <span className="text-ink-muted">Not offered in any term yet</span>}
        </Detail>
        <Detail label="Faculty, majors and recommended semester" className="sm:col-span-3">
          <ul className="flex flex-col gap-1">
            {course.recommendedSemesters.map((entry) => (
              <li key={entry.majorId}>
                {entry.majorName} <span className="text-ink-muted">({[entry.major, entry.faculty].filter(Boolean).join(', ')})</span>: semester <span className="font-mono">{entry.semester}</span>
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
  const [pageSize, tableRef] = useTablePageSize()
  const toast = useToast()
  const queryClient = useQueryClient()
  // Search, filters and page live in the URL, so Back from the form returns here unchanged.
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState({ key: 'code', direction: 'asc' })
  const [viewing, setViewing] = useState(null)
  const [deleting, setDeleting] = useState(null)

  const { data, isPending, error, refetch } = useQuery({ queryKey: QUERY_KEY, queryFn: getCatalogueCourses })
  const majors = useQuery({ queryKey: ['majors'], queryFn: getMajors })
  // A course's season comes from the terms it is offered in.
  const { seasonsOf } = useOfferingSeasons()

  const remove = useMutation({
    mutationFn: (course) => deleteCourse(course.id),
    onSuccess: (_, course) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      // Offerings show the course's code and name.
      queryClient.invalidateQueries({ queryKey: ['offerings'] })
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
  const values = { type: params.get('type') ?? '', major: params.get('major') ?? '', semester: params.get('semester') ?? '', season: params.get('season') ?? '' }
  const all = data?.courses ?? []
  const needle = search.trim().toLowerCase()
  const matching = all
    .filter((course) => !needle || `${course.code} ${course.name}`.toLowerCase().includes(needle))
    .filter((course) => !values.type || course.type === values.type)
    .filter((course) => !values.major || course.majors.some((major) => major.id === values.major))
    .filter((course) => !values.semester || course.recommendedSemesters.some((entry) => String(entry.semester) === values.semester && (!values.major || entry.majorId === values.major)))
    .filter((course) => !values.season || seasonsOf(course.id).some((season) => season.value === values.season))
    .sort((a, b) => SORTERS[sort.key](a, b) * (sort.direction === 'asc' ? 1 : -1))
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * pageSize, page * pageSize)
  const filtered = Boolean(needle || values.type || values.major || values.semester || values.season)

  const filters = [
    { key: 'type', label: 'Type', options: COURSE_TYPES },
    { key: 'major', label: 'Major', options: (majors.data?.majors ?? []).map((major) => ({ value: major.id, label: major.code })) },
    { key: 'semester', label: 'Recommended semester', options: SEMESTER_OPTIONS },
    { key: 'season', label: 'Offering season', options: TERM_SEASONS },
  ]

  const clearFilters = () => setParams({}, { replace: true })

  const openDelete = (course) => {
    remove.reset()
    setDeleting(course)
  }

  const columns = [
    { key: 'code', header: 'Code', sortable: true, mono: true, width: '120px', copy: 'course code', render: (course) => <span className="font-medium text-ink-strong">{course.code}</span> },
    { key: 'name', header: 'Name', sortable: true, render: (course) => <span className="text-ink-strong">{course.name}</span> },
    {
      key: 'hours',
      header: 'Credit hours',
      sortable: true,
      mono: true,
      width: '130px',
      render: (course) => (
        <span title="Lecture / tutorial / lab hours">
          {creditHours(course)} <span className="text-ink-muted">({course.lectureHours} / {course.tutorialHours} / {course.labHours})</span>
        </span>
      ),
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
      key: 'season',
      header: 'Offering season',
      render: (course) => {
        const seasons = seasonsOf(course.id)
        return seasons.length ? seasons.map((season) => season.label).join(', ') : <span className="text-ink-muted">Not offered</span>
      },
    },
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

      <ElectiveRequirementsEditor />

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
        ref={tableRef}
        pageSize={pageSize}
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

      {viewing && !deleting ? <CourseDetails course={viewing} seasons={seasonsOf(viewing.id)} onClose={() => setViewing(null)} onDelete={() => openDelete(viewing)} /> : null}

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

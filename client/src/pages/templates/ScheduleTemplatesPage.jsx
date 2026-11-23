import ElectiveSchedulesPanel from './ElectiveSchedulesPanel.jsx'
import Input from '../../components/ui/Input.jsx'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import DataTable, { TABLE_PAGE_SIZE } from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Meter from '../../components/ui/Meter.jsx'
import Select from '../../components/ui/Select.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useToast } from '../../hooks/useToast.js'
import { assignCohort, getCohortAssignments, unassignCohort } from '../../services/groupAssignmentService.js'
import { deleteCohortTemplates, generateTemplates, getCohortMajors, getCohortTemplates, getTerms } from '../../services/templateService.js'
import { formatRelative, plural } from '../../utils/formatters.js'
import { TEMPLATE_KINDS, finalSessions, sessionCounts, templateName, templatePath } from '../../utils/templates.js'
import { weekSummary } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Setup' }, { label: 'Schedule Templates' }]
const PAGE_SIZE = TABLE_PAGE_SIZE
const ALL = 'ALL'
const { LECTURE, TUTORIAL } = TEMPLATE_KINDS

const KIND_TEXT = {
  [LECTURE]: { noun: 'lecture schedules', title: 'Lectures' },
  [TUTORIAL]: { noun: 'tutorial and lab schedules', title: 'Tutorials and labs' },
}

// What the server answers with 409 and a code (templateService.js).
const ACTIVE_TERM_REQUIRED = 'ACTIVE_TERM_REQUIRED'
const TEMPLATES_EXIST = 'TEMPLATES_EXIST'
const LECTURES_REQUIRED = 'LECTURES_REQUIRED'
const SCHEDULE_PUBLISHED = 'SCHEDULE_PUBLISHED'

const daysOff = (sessions) => (sessions.length ? weekSummary(sessions).daysOff.join(', ') || 'None' : <span className="text-ink-muted">No sessions</span>)

const students = {
  key: 'students',
  header: 'Planned seats',
  width: '200px',
  render: (template) => (
    <span className="flex items-center gap-2">
      <Meter className="flex-1" tone="neutral" value={template.plannedStudents} max={template.capacity} label={`Planned seats of ${templateName(template)}`} />
      <span className="w-17 text-right font-mono text-caption">
        {template.plannedStudents} / {template.capacity}
      </span>
    </span>
  ),
}
const updatedAt = { key: 'updatedAt', header: 'Last update', render: (template) => <span className="text-ink-muted">{formatRelative(template.updatedAt)}</span> }

const LECTURE_COLUMNS = [
  { key: 'group', header: 'Lecture group', render: (template) => <span className="font-medium text-ink-strong">Group {template.groupNumber}</span> },
  students,
  { key: 'sessions', header: 'Lectures', align: 'right', mono: true, render: (template) => template.sessions.length },
  { key: 'daysOff', header: 'Days off', render: (template) => daysOff(template.sessions) },
  updatedAt,
]

// One row per tutorial group: its final week, lectures included.
const FINAL_COLUMNS = [
  { key: 'group', header: 'Tutorial group', render: (template) => <span className="font-medium text-ink-strong">{templateName(template)}</span> },
  students,
  { key: 'sessions', header: 'Sessions', render: (template) => sessionCounts(finalSessions(template)) || <span className="text-ink-muted">No sessions</span> },
  { key: 'daysOff', header: 'Days off', render: (template) => daysOff(finalSessions(template)) },
  updatedAt,
]

const ASSIGNMENT_COLUMNS = [
  { key: 'student', header: 'Student', render: (row) => <span className="font-medium text-ink-strong">{row.fullName}</span> },
  { key: 'studentNumber', header: 'Student ID', mono: true, render: (row) => row.studentNumber || 'None' },
  { key: 'group', header: 'Lecture group', render: (row) => `Group ${row.groupNumber}` },
  { key: 'tutorial', header: 'Tutorial group', render: (row) => `Tutorial ${row.tutorialNumber}` },
]

// The generated schedules of one cohort (a major and a semester) in the active
// term, the only one schedules are made for: lectures first, then one final
// schedule per tutorial group, with its tutorials and labs fitted around them
// (reqs 28, 29), then the students assigned to the groups (req 30). Lectures
// can be changed until the tutorials are generated, and tutorials and labs
// until students are assigned.
export default function ScheduleTemplatesPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // The cohort lives in the URL, so the editor's Back link returns to it.
  const [params, setParams] = useSearchParams()
  const [group, setGroup] = useState(ALL)
  const [page, setPage] = useState(1)
  // The kind of schedule waiting for confirmation before it is generated.
  const [confirming, setConfirming] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [assigning, setAssigning] = useState(false)
  // What is being unassigned: 'ALL', or one assignment row.
  const [unassigning, setUnassigning] = useState(null)
  const [studentPage, setStudentPage] = useState(1)

  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const majors = useQuery({ queryKey: ['cohort-majors'], queryFn: getCohortMajors })
  const termList = terms.data?.terms ?? []
  const majorList = majors.data?.majors ?? []
  // Schedules are made for the active term only; an administrator chooses it.
  const term = termList.find((item) => item.active)
  const major = majorList.find((item) => item.id === params.get('major')) ?? majorList[0]
  const requestedSemester = Number(params.get('semester'))
  const semester = Number.isInteger(requestedSemester) && requestedSemester > 0 ? requestedSemester : null
  const cohort = term && major && semester && semester !== 8 ? { termId: term.id, majorId: major.id, semester } : null
  const cohortName = cohort ? `${major.code} semester ${semester}` : ''

  const queryKey = ['schedule-templates', cohort?.termId, cohort?.majorId, cohort?.semester]
  const templates = useQuery({ queryKey, queryFn: () => getCohortTemplates(cohort), enabled: Boolean(cohort) })
  const lectures = templates.data?.lectures ?? []
  const tutorials = templates.data?.tutorials ?? []
  const capacities = templates.data?.capacities
  const assignmentsKey = ['schedule-assignments', cohort?.termId, cohort?.majorId, cohort?.semester]
  const assignments = useQuery({ queryKey: assignmentsKey, queryFn: () => getCohortAssignments(cohort), enabled: Boolean(cohort) })
  const assigned = assignments.data?.assignments ?? []
  const published = Boolean(assignments.data?.published) || [...lectures, ...tutorials].some((template) => template.published)

  // A refusal that means the page is out of date: load what changed.
  const refreshAfter = (error) => {
    if (error.code === ACTIVE_TERM_REQUIRED) queryClient.invalidateQueries({ queryKey: ['terms'] })
    if ([TEMPLATES_EXIST, LECTURES_REQUIRED, SCHEDULE_PUBLISHED, 'TUTORIALS_REQUIRED', 'STUDENT_SCHEDULE_REFERENCED'].includes(error.code)) {
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      queryClient.invalidateQueries({ queryKey: ['schedule-assignments'] })
    }
  }
  const refreshAssignments = () => {
    // Assigning publishes the schedules, and a student's schedule comes from their group.
    queryClient.invalidateQueries({ queryKey: ['schedule-assignments'] })
    queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
    queryClient.invalidateQueries({ queryKey: ['schedule'] })
  }

  const generation = useMutation({
    mutationFn: (kind) => generateTemplates(kind, cohort),
    onSuccess: (result, kind) => {
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      setConfirming(null)
      const groups = kind === LECTURE ? plural(result.groupCount, 'lecture group') : `${plural(result.subgroupCount, 'tutorial group')} in ${plural(result.groupCount, 'lecture group')}`
      toast.success(`Generated the ${KIND_TEXT[kind].noun} of ${cohortName}`, { description: `${groups} for ${plural(result.studentCount, 'student')}${result.warnings?.length ? `. ${result.warnings.join(' ')}` : ''}` })
    },
    onError: refreshAfter,
  })

  const deletion = useMutation({
    mutationFn: () => deleteCohortTemplates(cohort),
    onSuccess: (result) => {
      // Both lists are empty now, and the cohort is back at generating lectures.
      queryClient.setQueryData(queryKey, (current) => (current ? { ...current, lectures: [], tutorials: [] } : current))
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      queryClient.invalidateQueries({ queryKey: ['schedule-assignments'] })
      setDeleting(false)
      setGroup(ALL)
      setPage(1)
      toast.success(`Deleted the schedules of ${cohortName}`, { description: `${plural(result.lectures, 'lecture schedule')} and ${plural(result.tutorials, 'final schedule')}` })
    },
    onError: refreshAfter,
  })

  const assignment = useMutation({
    mutationFn: () => assignCohort(cohort),
    onSuccess: (result) => {
      refreshAssignments()
      setAssigning(false)
      setStudentPage(1)
      if (result.assigned) toast.success(`Assigned ${plural(result.assigned, 'student')} of ${cohortName}`, { description: result.unchanged ? `${plural(result.unchanged, 'student')} already had a group` : 'The schedules are now published' })
      else toast.success(`No student of ${cohortName} was waiting for a group`, { description: `${plural(result.total, 'student')} already assigned` })
    },
    onError: (error) => {
      refreshAfter(error)
      // Losing the response does not tell us whether the transaction committed.
      if (error.status === 0 || error.status >= 500) refreshAssignments()
    },
  })

  const unassignment = useMutation({
    mutationFn: (target) => unassignCohort(cohort, target === ALL ? undefined : target.studentId),
    onSuccess: (result, target) => {
      refreshAssignments()
      setUnassigning(null)
      toast.success(target === ALL ? `Unassigned ${plural(result.removed, 'student')} of ${cohortName}` : `${target.fullName} was removed from their group`)
    },
    onError: refreshAfter,
  })

  const setParam = (key, value) => {
    setGroup(ALL)
    setPage(1)
    setStudentPage(1)
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )
  }

  const openConfirm = (kind) => {
    generation.reset()
    setConfirming(kind)
  }

  const groupNumbers = [...new Set(tutorials.map((template) => template.groupNumber))]
  const visible = tutorials.filter((template) => group === ALL || template.groupNumber === group)
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const loading = Boolean(cohort) && templates.isPending
  const assignedTo = (template) => assigned.filter((row) => row.groupNumber === template.groupNumber && (template.tutorialNumber == null || row.tutorialNumber === template.tutorialNumber)).length
  const assignedColumn = { key: 'assigned', header: 'Assigned', align: 'right', mono: true, render: assignedTo }
  const withAssigned = (columns) => (assigned.length ? [...columns.slice(0, 2), assignedColumn, ...columns.slice(2)] : columns)
  const studentPageCount = Math.max(1, Math.ceil(assigned.length / PAGE_SIZE))
  const currentStudentPage = Math.min(studentPage, studentPageCount)
  const open = (template) => navigate(templatePath(template))
  const setupError = terms.error ?? majors.error

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Schedule Templates"
        meta={[term ? `${term.name}, the active term` : null, cohort ? cohortName : null, 'Generated from the published course offerings of a major and semester']}
        actions={
          cohort ? (
            <Button
              variant="danger-quiet"
              icon="trash"
              disabledReason={
                loading || assignments.isPending
                  ? 'Loading the schedules'
                  : assigned.length
                    ? 'Unassign the students of this cohort first'
                    : templates.error || lectures.length || tutorials.length
                      ? undefined
                      : 'This cohort has no schedules to delete'
              }
              onClick={() => {
                deletion.reset()
                setDeleting(true)
              }}
            >
              Delete cohort schedules
            </Button>
          ) : null
        }
      />

      <Card>
        <Card.Body className="grid gap-4 md:grid-cols-2">
          <Field label="Major">
            {(props) => (
              <Select {...props} value={major?.id ?? ''} disabled={!majorList.length} options={majorList.map((item) => ({ value: item.id, label: item.code }))} onChange={(event) => setParam('major', event.target.value)} />
            )}
          </Field>
          <Field label="Semester">
            {(props) => (
              <Input {...props} type="number" min="1" step="1" placeholder="Semester (except 8)" value={semester ?? ''} onChange={(event) => setParam('semester', event.target.value)} />
            )}
          </Field>
        </Card.Body>
      </Card>

      {semester === 8 ? <Alert tone="info" title="Semester 8 is reserved for the bachelor project">Schedule templates and group assignments are unavailable for this semester.</Alert> : null}

      {setupError ? (
        <Card>
          <ErrorState title="Couldn't load the terms and majors" error={setupError} onRetry={() => (terms.error ? terms.refetch() : majors.refetch())} />
        </Card>
      ) : !cohort ? (
        <Card>
          <EmptyState
            icon="calendar"
            title={terms.isPending || majors.isPending ? 'Loading the term and majors' : !term ? 'No academic term is active' : !major ? 'No majors yet' : 'Choose a semester'}
            description={
              !term && !terms.isPending
                ? 'Schedules are generated for the active term only. An administrator must activate a term before schedules can be generated, changed or assigned.'
                : `Schedules are generated for one major and semester at a time${term ? ` in ${term.name}, the active term` : ''}, from the published course offerings recommended for that semester.`
            }
          />
        </Card>
      ) : templates.error ? (
        <Card>
          <ErrorState title="Couldn't load the schedules" error={templates.error} onRetry={templates.refetch} />
        </Card>
      ) : (
        <>
          {templates.data?.dayOffSummary?.targetDaysOff != null ? <Alert tone={templates.data.dayOffSummary.warnings?.length ? 'warning' : 'info'} title={tutorials.length ? semester >= 9 ? `Core timetable: ${templates.data.dayOffSummary.achievedDaysOff ?? 'pending'} days without core classes` : `Final schedules: ${templates.data.dayOffSummary.achievedDaysOff ?? 'pending'} teaching days off` : `Final schedule target: ${templates.data.dayOffSummary.targetDaysOff} teaching days off`}>
            {semester >= 9 ? `${templates.data.dayOffSummary.targetDaysOff} days off are reserved. Electives may use the other empty days and free positions; the core meetings stay in place.` : 'Every tutorial in a lecture group shares its off days. All groups in this major and semester share the same number of days off.'} {templates.data.dayOffSummary.warnings?.join(' ')}
          </Alert> : null}
          {published ? (
            <Alert tone="locked" icon="info" title="These schedules are published.">
              Students were assigned to them, so they can no longer be changed. To start over, unassign every student, delete the cohort's schedules and generate them again.
            </Alert>
          ) : null}


          <section className="flex min-w-0 flex-col gap-3" aria-label="Lecture schedules">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-section font-semibold text-ink-strong">1. Lectures</h2>
                <p className="text-small text-ink-muted">One schedule per lecture group{capacities ? ` of up to ${capacities.LECTURE} students` : ''}. They can be changed until the tutorials and labs are generated around them.</p>
              </div>
              <Button variant={lectures.length ? 'secondary' : 'primary'} disabledReason={loading ? 'Loading the schedules' : lectures.length ? "Lecture schedules already exist for this cohort. Delete the cohort's schedules to generate them again." : undefined} onClick={() => openConfirm(LECTURE)}>
                Generate lecture schedules
              </Button>
            </div>
            <DataTable
              caption={`Lecture schedules of ${cohortName}`}
              columns={withAssigned(LECTURE_COLUMNS)}
              rows={lectures}
              loading={loading}
              skeletonRows={2}
              onRowClick={open}
              rowLabel={(template) => `Open the schedule of ${templateName(template)}`}
              empty={{
                icon: 'calendar',
                title: `No lecture schedules for ${cohortName} yet`,
                description: 'Generating places every lecture of the published offerings in a free slot, with a lecturer from the offering and a lecture room.',
              }}
            />
          </section>

          <section className="flex min-w-0 flex-col gap-3" aria-label="Final schedules">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-section font-semibold text-ink-strong">2. Final schedules</h2>
                <p className="text-small text-ink-muted">
                  One schedule per tutorial group{capacities ? ` of up to ${capacities.TUTORIAL} students` : ''}: the lectures of its group with its own tutorials and labs, fitted around them.
                </p>
              </div>
              <Button
                variant={lectures.length && !tutorials.length ? 'primary' : 'secondary'}
                disabledReason={loading ? 'Loading the schedules' : !lectures.length ? 'Generate the lecture schedules first' : tutorials.length ? "Tutorial and lab schedules already exist for this cohort. Delete the cohort's schedules to generate them again." : undefined}
                onClick={() => openConfirm(TUTORIAL)}
              >
                Generate tutorial and lab schedules
              </Button>
            </div>
            {groupNumbers.length > 1 ? (
              <Tabs
                label="Lecture group"
                value={group}
                onChange={(next) => {
                  setGroup(next)
                  setPage(1)
                }}
                tabs={[{ key: ALL, label: 'All groups', count: tutorials.length }, ...groupNumbers.map((number) => ({ key: number, label: `Group ${number}`, count: tutorials.filter((template) => template.groupNumber === number).length }))]}
              />
            ) : null}
            <DataTable
              className="vt-tab-panel"
              caption={`Final schedules of ${cohortName}`}
              columns={withAssigned(FINAL_COLUMNS)}
              rows={visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)}
              loading={loading}
              skeletonRows={3}
              page={currentPage}
              pageSize={PAGE_SIZE}
              total={visible.length}
              onPageChange={setPage}
              onRowClick={open}
              rowLabel={(template) => `Open the schedule of ${templateName(template)}`}
              empty={{
                icon: 'calendar',
                title: `No final schedules for ${cohortName} yet`,
                description: lectures.length ? 'Generating gives every tutorial group its tutorials and labs, with a teaching assistant from the offering and a room of the right type.' : 'They are generated after the lecture schedules, which they are fitted around.',
              }}
            />
          </section>

          {semester >= 9 ? <ElectiveSchedulesPanel cohort={cohort} ready={Boolean(lectures.length && tutorials.length)} /> : null}

          <section className="flex min-w-0 flex-col gap-3" aria-label="Group assignment">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="flex items-center gap-2 text-section font-semibold text-ink-strong">
                  {semester >= 9 ? '4. Group assignment' : '3. Group assignment'}
                  {tutorials.length ? <Badge tone={published ? 'success' : 'neutral'}>{published ? 'Published' : 'Not published'}</Badge> : null}
                </h2>
                <p className="text-small text-ink-muted">
                  Every active normal student of {cohortName} gets a lecture group and a tutorial group, the emptiest first
                  {assignments.data ? `, up to ${assignments.data.seats.LECTURE} and ${assignments.data.seats.TUTORIAL} students each` : ''}. Advising students are not assigned here.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {assigned.length ? (
                  <Button
                    variant="danger-quiet"
                    onClick={() => {
                      unassignment.reset()
                      setUnassigning(ALL)
                    }}
                  >
                    Unassign all
                  </Button>
                ) : null}
                <Button
                  variant={tutorials.length ? 'primary' : 'secondary'}
                  icon="users"
                  disabledReason={loading || assignments.isPending ? 'Loading the schedules' : !tutorials.length ? 'Generate the lecture, tutorial and lab schedules first' : undefined}
                  onClick={() => {
                    assignment.reset()
                    setAssigning(true)
                  }}
                >
                  Assign students
                </Button>
              </div>
            </div>
            <DataTable
              caption={`Students assigned to the groups of ${cohortName}`}
              columns={[
                ...ASSIGNMENT_COLUMNS,
                {
                  key: 'actions',
                  header: '',
                  align: 'right',
                  render: (row) => (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Unassign ${row.fullName}`}
                      onClick={() => {
                        unassignment.reset()
                        setUnassigning(row)
                      }}
                    >
                      Unassign
                    </Button>
                  ),
                },
              ]}
              rows={assigned.slice((currentStudentPage - 1) * PAGE_SIZE, currentStudentPage * PAGE_SIZE)}
              loading={assignments.isPending}
              error={assignments.error}
              onRetry={assignments.refetch}
              skeletonRows={3}
              page={currentStudentPage}
              pageSize={PAGE_SIZE}
              total={assigned.length}
              onPageChange={setStudentPage}
              empty={{
                icon: 'users',
                title: `No student of ${cohortName} is assigned yet`,
                description: published
                  ? 'Assign students to give every active normal student of the cohort a group again.'
                  : tutorials.length
                    ? 'Assigning publishes the schedules: finish changing the tutorials and labs first.'
                    : 'Students are assigned once the lecture, tutorial and lab schedules are generated.',
              }}
            />
          </section>
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirming)}
        tone="default"
        icon="calendar"
        title={confirming ? `Generate the ${KIND_TEXT[confirming].noun} of ${cohortName}?` : ''}
        description={
          confirming === LECTURE
            ? `Every published offering recommended for ${cohortName} in ${term?.name} gets its lectures placed. Publish all of them first: afterwards no further offering can be published for this cohort. The lectures can be changed until the tutorials and labs are generated.`
            : `Every tutorial group of ${cohortName} gets its tutorials and labs placed around the lectures as they are saved now. After this the lectures can't be changed: only deleting the cohort's schedules starts over.`
        }
        confirmLabel="Generate schedules"
        loading={generation.isPending}
        error={generation.error ? `${generation.error.message}${generation.error.code === TEMPLATES_EXIST ? ". Delete the cohort's schedules to generate them again." : ''}` : undefined}
        onCancel={() => setConfirming(null)}
        onConfirm={() => generation.mutate(confirming)}
      />

      <ConfirmDialog
        open={deleting}
        title={`Delete every schedule of ${cohortName}?`}
        description={`This deletes ${plural(lectures.length, 'lecture schedule')} and ${plural(tutorials.length, 'final schedule')} of ${major?.name}, semester ${semester}, in ${term?.name}, with every change made to them. The cohort starts again from generating lectures.`}
        confirmLabel="Delete cohort schedules"
        loading={deletion.isPending}
        error={deletion.error ? `${deletion.error.message}. Nothing was deleted.` : undefined}
        onCancel={() => setDeleting(false)}
        onConfirm={() => deletion.mutate()}
      />

      <ConfirmDialog
        open={assigning}
        tone="default"
        icon="users"
        title={`Assign the students of ${cohortName}?`}
        description={
          published
            ? `Every active normal student of ${major?.name}, semester ${semester}, who has no group yet gets one. Students already assigned keep theirs.`
            : `Every active normal student of ${major?.name}, semester ${semester}, gets a lecture group and a tutorial group in ${term?.name}. This publishes the schedules: they can't be changed afterwards, even if the students are unassigned.`
        }
        confirmLabel="Assign students"
        loading={assignment.isPending}
        error={assignment.error ? `${assignment.error.message}${assignment.error.status === 0 || assignment.error.status >= 500 ? ' Assignment may still be finishing. Check the assignments before trying again.' : ''}` : undefined}
        onCancel={() => setAssigning(false)}
        onConfirm={() => assignment.mutate()}
      />

      <ConfirmDialog
        open={Boolean(unassigning)}
        icon="users"
        title={unassigning === ALL ? `Unassign every student of ${cohortName}?` : `Unassign ${unassigning?.fullName}?`}
        description={
          unassigning === ALL
            ? `${plural(assigned.length, 'student')} lose their lecture and tutorial group in ${term?.name}, and with it their schedule. The schedules stay published.`
            : `They lose Group ${unassigning?.groupNumber} · Tutorial ${unassigning?.tutorialNumber} in ${term?.name}, and with it their schedule.`
        }
        confirmLabel={unassigning === ALL ? 'Unassign all' : 'Unassign student'}
        loading={unassignment.isPending}
        error={unassignment.error?.message}
        onCancel={() => setUnassigning(null)}
        onConfirm={() => unassignment.mutate(unassigning)}
      />
    </>
  )
}

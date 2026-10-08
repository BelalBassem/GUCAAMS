import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Meter from '../../components/ui/Meter.jsx'
import Select from '../../components/ui/Select.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useToast } from '../../hooks/useToast.js'
import { deleteCohortTemplates, generateTemplates, getCohortMajors, getCohortTemplates, getTerms } from '../../services/templateService.js'
import { formatRelative, plural } from '../../utils/formatters.js'
import { SEMESTERS } from '../../utils/statuses.js'
import { TEMPLATE_KINDS, finalSessions, sessionCounts, templateName, templatePath } from '../../utils/templates.js'
import { weekSummary } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Setup' }, { label: 'Schedule Templates' }]
const PAGE_SIZE = 10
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

// The generated schedules of one cohort (a term, a major and a semester):
// lectures first, then one final schedule per tutorial group, with its
// tutorials and labs fitted around them (reqs 28, 29). Each opens in the
// editor. Only the active term's schedules can be generated, changed or deleted.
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

  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const majors = useQuery({ queryKey: ['cohort-majors'], queryFn: getCohortMajors })
  const termList = terms.data?.terms ?? []
  const majorList = majors.data?.majors ?? []
  const term = termList.find((item) => item.id === params.get('term')) ?? termList.find((item) => item.active) ?? termList[0]
  const major = majorList.find((item) => item.id === params.get('major')) ?? majorList[0]
  const semester = SEMESTERS.includes(Number(params.get('semester'))) ? Number(params.get('semester')) : null
  const cohort = term && major && semester ? { termId: term.id, majorId: major.id, semester } : null
  const cohortName = cohort ? `${major.code} semester ${semester}` : ''

  // Schedules change in the active term only; an administrator chooses it.
  const activeTerm = termList.find((item) => item.active)
  const lockedReason = !term || term.active ? undefined : activeTerm ? `Schedules can only be changed in the active term, ${activeTerm.name}` : 'No academic term is active'

  const queryKey = ['schedule-templates', cohort?.termId, cohort?.majorId, cohort?.semester]
  const templates = useQuery({ queryKey, queryFn: () => getCohortTemplates(cohort), enabled: Boolean(cohort) })
  const lectures = templates.data?.lectures ?? []
  const tutorials = templates.data?.tutorials ?? []
  const capacities = templates.data?.capacities

  // A refusal that means the page is out of date: load what changed.
  const refreshAfter = (error) => {
    if (error.code === ACTIVE_TERM_REQUIRED) queryClient.invalidateQueries({ queryKey: ['terms'] })
    if (error.code === TEMPLATES_EXIST || error.code === LECTURES_REQUIRED) queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
  }

  const generation = useMutation({
    mutationFn: (kind) => generateTemplates(kind, cohort),
    onSuccess: (result, kind) => {
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      setConfirming(null)
      const groups = kind === LECTURE ? plural(result.groupCount, 'lecture group') : `${plural(result.subgroupCount, 'tutorial group')} in ${plural(result.groupCount, 'lecture group')}`
      toast.success(`Generated the ${KIND_TEXT[kind].noun} of ${cohortName}`, { description: `${groups} for ${plural(result.studentCount, 'student')}` })
    },
    onError: refreshAfter,
  })

  const deletion = useMutation({
    mutationFn: () => deleteCohortTemplates(cohort),
    onSuccess: (result) => {
      // Both lists are empty now, and the cohort is back at generating lectures.
      queryClient.setQueryData(queryKey, (current) => (current ? { ...current, lectures: [], tutorials: [] } : current))
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      setDeleting(false)
      setGroup(ALL)
      setPage(1)
      toast.success(`Deleted the schedules of ${cohortName}`, { description: `${plural(result.lectures, 'lecture schedule')} and ${plural(result.tutorials, 'final schedule')}` })
    },
    onError: refreshAfter,
  })

  const setParam = (key, value) => {
    setGroup(ALL)
    setPage(1)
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
  const open = (template) => navigate(templatePath(template))
  const setupError = terms.error ?? majors.error

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Schedule Templates"
        meta={[cohort ? `${term.name} · ${cohortName}` : null, 'Generated from the published course offerings of a major and semester']}
        actions={
          cohort ? (
            <Button
              variant="danger-quiet"
              icon="trash"
              disabledReason={loading ? 'Loading the schedules' : (lockedReason ?? (templates.error || lectures.length || tutorials.length ? undefined : 'This cohort has no schedules to delete'))}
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
        <Card.Body className="grid gap-4 md:grid-cols-3">
          <Field label="Academic term">
            {(props) => (
              <Select
                {...props}
                value={term?.id ?? ''}
                disabled={!termList.length}
                options={termList.map((item) => ({ value: item.id, label: item.active ? `${item.name} (active)` : item.name }))}
                onChange={(event) => setParam('term', event.target.value)}
              />
            )}
          </Field>
          <Field label="Major">
            {(props) => (
              <Select {...props} value={major?.id ?? ''} disabled={!majorList.length} options={majorList.map((item) => ({ value: item.id, label: item.code }))} onChange={(event) => setParam('major', event.target.value)} />
            )}
          </Field>
          <Field label="Semester">
            {(props) => (
              <Select
                {...props}
                placeholder="Choose a semester"
                value={semester ?? ''}
                options={SEMESTERS.map((item) => ({ value: item, label: `Semester ${item}` }))}
                onChange={(event) => setParam('semester', event.target.value)}
              />
            )}
          </Field>
        </Card.Body>
      </Card>

      {lockedReason ? (
        <Alert tone="locked" icon="info" title={activeTerm ? `${term.name} is not the active term.` : 'No academic term is active.'}>
          {activeTerm
            ? `Its schedules can be viewed here. Generating, changing and deleting schedules is for the active term, ${activeTerm.name}.`
            : 'Schedules can be viewed, but not generated, changed or deleted, until an administrator activates a term.'}
        </Alert>
      ) : null}

      {setupError ? (
        <Card>
          <ErrorState title="Couldn't load the terms and majors" error={setupError} onRetry={() => (terms.error ? terms.refetch() : majors.refetch())} />
        </Card>
      ) : !cohort ? (
        <Card>
          <EmptyState
            icon="calendar"
            title={terms.isPending || majors.isPending ? 'Loading the terms and majors' : !term ? 'No academic terms yet' : !major ? 'No majors yet' : 'Choose a semester'}
            description="Schedules are generated for one term, major and semester at a time, from the published course offerings recommended for that semester."
          />
        </Card>
      ) : templates.error ? (
        <Card>
          <ErrorState title="Couldn't load the schedules" error={templates.error} onRetry={templates.refetch} />
        </Card>
      ) : (
        <>
          <section className="flex min-w-0 flex-col gap-3" aria-label="Lecture schedules">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-section font-semibold text-ink-strong">1. Lectures</h2>
                <p className="text-small text-ink-muted">One schedule per lecture group{capacities ? ` of up to ${capacities.LECTURE} students` : ''}. Review and change them before generating the tutorials and labs.</p>
              </div>
              <Button variant={lectures.length ? 'secondary' : 'primary'} disabledReason={loading ? 'Loading the schedules' : (lockedReason ?? (lectures.length ? "Lecture schedules already exist for this cohort. Open one to change it, or delete the cohort's schedules to generate again." : undefined))} onClick={() => openConfirm(LECTURE)}>
                Generate lecture schedules
              </Button>
            </div>
            <DataTable
              caption={`Lecture schedules of ${cohortName}`}
              columns={LECTURE_COLUMNS}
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
                disabledReason={
                  loading
                    ? 'Loading the schedules'
                    : (lockedReason ??
                      (!lectures.length ? 'Generate the lecture schedules first' : tutorials.length ? "Tutorial and lab schedules already exist for this cohort. Open one to change it, or delete the cohort's schedules to generate again." : undefined))
                }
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
              caption={`Final schedules of ${cohortName}`}
              columns={FINAL_COLUMNS}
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

          <Alert tone="locked" icon="info" title="These schedules can't be published or given to students yet.">
The server has no publication or student-assignment step for generated schedules. Planned seats are what each group is sized for, not students assigned to it.
          </Alert>
        </>
      )}

      <ConfirmDialog
        open={Boolean(confirming)}
        tone="default"
        icon="calendar"
        title={confirming ? `Generate the ${KIND_TEXT[confirming].noun} of ${cohortName}?` : ''}
        description={
          confirming === LECTURE
            ? `Every published offering recommended for ${cohortName} in ${term?.name} gets its lectures placed. Publish all of them first: afterwards no further offering can be published for this cohort. Review the lectures before generating the tutorials and labs.`
            : `Every tutorial group of ${cohortName} gets its tutorials and labs placed around the lectures as they are saved now.`
        }
        confirmLabel="Generate schedules"
        loading={generation.isPending}
        error={generation.error ? `${generation.error.message}${generation.error.code === TEMPLATES_EXIST ? ". Open one to change it, or delete the cohort's schedules to generate again." : ''}` : undefined}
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
    </>
  )
}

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
import { generateTemplates, getCohortMajors, getCohortTemplates, getTerms } from '../../services/templateService.js'
import { formatRelative, plural } from '../../utils/formatters.js'
import { SEMESTERS } from '../../utils/statuses.js'
import { TEMPLATE_KINDS, templateName, templatePath } from '../../utils/templates.js'
import { SESSION_TYPE_LABELS, weekSummary } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Setup' }, { label: 'Schedule Templates' }]
const PAGE_SIZE = 10
const ALL = 'ALL'
const { LECTURE, TUTORIAL } = TEMPLATE_KINDS

const KIND_TEXT = {
  [LECTURE]: { noun: 'lecture schedules', title: 'Lectures' },
  [TUTORIAL]: { noun: 'tutorial and lab schedules', title: 'Tutorials and labs' },
}

const daysOff = (template) => (template.sessions.length ? weekSummary(template.sessions).daysOff.join(', ') || 'None' : <span className="text-ink-muted">No sessions</span>)

const sharedColumns = [
  {
    key: 'students',
    header: 'Planned students',
    width: '200px',
    render: (template) => (
      <span className="flex items-center gap-2">
        <Meter className="flex-1" tone="neutral" value={template.plannedStudents} max={template.capacity} label={`Planned students of ${templateName(template)}`} />
        <span className="w-17 text-right font-mono text-caption">
          {template.plannedStudents} / {template.capacity}
        </span>
      </span>
    ),
  },
  { key: 'sessions', header: 'Sessions', align: 'right', mono: true, render: (template) => template.sessions.length },
  { key: 'daysOff', header: 'Days off', render: daysOff },
  { key: 'updatedAt', header: 'Last update', render: (template) => <span className="text-ink-muted">{formatRelative(template.updatedAt)}</span> },
]

const LECTURE_COLUMNS = [{ key: 'group', header: 'Lecture group', render: (template) => <span className="font-medium text-ink-strong">Group {template.groupNumber}</span> }, ...sharedColumns]

const TUTORIAL_COLUMNS = [
  {
    key: 'group',
    header: 'Tutorial group',
    render: (template) => (
      <span className="font-medium text-ink-strong">
        Group {template.groupNumber} · Tutorial {template.tutorialNumber}
      </span>
    ),
  },
  { key: 'type', header: 'Sessions of', render: (template) => SESSION_TYPE_LABELS[template.type] },
  ...sharedColumns,
]

// The generated schedules of one cohort (a term, a major and a semester):
// lectures first, then tutorials and labs fitted around them (reqs 28, 29).
// Each template opens in the editor.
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

  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const majors = useQuery({ queryKey: ['cohort-majors'], queryFn: getCohortMajors })
  const termList = terms.data?.terms ?? []
  const majorList = majors.data?.majors ?? []
  const term = termList.find((item) => item.id === params.get('term')) ?? termList.find((item) => item.active) ?? termList[0]
  const major = majorList.find((item) => item.id === params.get('major')) ?? majorList[0]
  const semester = SEMESTERS.includes(Number(params.get('semester'))) ? Number(params.get('semester')) : null
  const cohort = term && major && semester ? { termId: term.id, majorId: major.id, semester } : null
  const cohortName = cohort ? `${major.code} semester ${semester}` : ''

  const queryKey = ['schedule-templates', cohort?.termId, cohort?.majorId, cohort?.semester]
  const templates = useQuery({ queryKey, queryFn: () => getCohortTemplates(cohort), enabled: Boolean(cohort) })
  const lectures = templates.data?.lectures ?? []
  const tutorials = templates.data?.tutorials ?? []

  const generation = useMutation({
    mutationFn: (kind) => generateTemplates(kind, cohort),
    onSuccess: (result, kind) => {
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      setConfirming(null)
      const groups = kind === LECTURE ? plural(result.groupCount, 'lecture group') : `${plural(result.subgroupCount, 'tutorial group')} in ${plural(result.groupCount, 'lecture group')}`
      toast.success(`Generated the ${KIND_TEXT[kind].noun} of ${cohortName}`, { description: `${groups} for ${plural(result.studentCount, 'student')}` })
    },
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

      {setupError ? (
        <Card>
          <ErrorState title="Couldn't load the terms and majors" error={setupError} onRetry={() => (terms.error ? terms.refetch() : majors.refetch())} />
        </Card>
      ) : !cohort ? (
        <Card>
          <EmptyState
            icon="calendar"
            title={terms.isPending || majors.isPending ? 'Loading the terms and majors' : !term ? 'No academic terms yet' : !major ? 'No majors with students yet' : 'Choose a semester'}
            description="Schedules are generated for one term, major and semester at a time, from the published course offerings recommended for that semester."
          />
        </Card>
      ) : templates.error ? (
        <Card>
          <ErrorState title="Couldn't load the schedules" error={templates.error} onRetry={templates.refetch} />
        </Card>
      ) : (
        <>
          {templates.data && !templates.data.coursesKnown && lectures.length ? (
            <Alert tone="warning" icon="alert" title="Course names can't be shown yet.">
              The server lets only administrators read course offerings, so sessions are labelled with a short reference instead of the course code.
            </Alert>
          ) : null}

          <section className="flex min-w-0 flex-col gap-3" aria-label="Lecture schedules">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-section font-semibold text-ink-strong">1. Lectures</h2>
                <p className="text-small text-ink-muted">One schedule per lecture group of up to 200 students.</p>
              </div>
              <Button variant={lectures.length ? 'secondary' : 'primary'} disabledReason={loading ? 'Loading the schedules' : lectures.length ? 'Lecture schedules already exist for this cohort. Open one to change it.' : undefined} onClick={() => openConfirm(LECTURE)}>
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

          <section className="flex min-w-0 flex-col gap-3" aria-label="Tutorial and lab schedules">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-section font-semibold text-ink-strong">2. Tutorials and labs</h2>
                <p className="text-small text-ink-muted">Each lecture group is split into tutorial groups of up to 20 students, fitted around its lectures.</p>
              </div>
              <Button
                variant={lectures.length && !tutorials.length ? 'primary' : 'secondary'}
                disabledReason={loading ? 'Loading the schedules' : !lectures.length ? 'Generate the lecture schedules first' : tutorials.length ? 'Tutorial and lab schedules already exist for this cohort. Open one to change it.' : undefined}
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
              caption={`Tutorial and lab schedules of ${cohortName}`}
              columns={TUTORIAL_COLUMNS}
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
                title: `No tutorial or lab schedules for ${cohortName} yet`,
                description: lectures.length ? 'Generating gives every tutorial group its tutorials and labs, with a teaching assistant from the offering and a room of the right type.' : 'They are generated after the lecture schedules, which they are fitted around.',
              }}
            />
          </section>

          <Alert tone="locked" icon="info" title="These schedules can't be published or given to students yet.">
            The server has no publication or student-assignment step for generated schedules. They are saved as generated and can be reviewed and changed here.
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
            ? `Every published offering recommended for ${cohortName} in ${term?.name} gets its lectures placed. Publish all of them first: afterwards no further offering can be published for this cohort, and the schedules can be changed but not generated again.`
            : `Every tutorial group of ${cohortName} gets its tutorials and labs placed around the saved lectures. The schedules can be changed afterwards but not generated again.`
        }
        confirmLabel="Generate schedules"
        loading={generation.isPending}
        error={generation.error?.message}
        onCancel={() => setConfirming(null)}
        onConfirm={() => generation.mutate(confirming)}
      />
    </>
  )
}

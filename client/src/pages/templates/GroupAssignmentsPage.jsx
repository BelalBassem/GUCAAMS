import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Meter from '../../components/ui/Meter.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useToast } from '../../hooks/useToast.js'
import { assignStudentsToGroup, getGroupAssignments } from '../../services/groupAssignmentService.js'
import { getTerms } from '../../services/templateService.js'
import { plural } from '../../utils/formatters.js'
import { MAJORS, SEMESTERS, TEMPLATE_STATUS } from '../../utils/statuses.js'
import { dayLabel } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Students', to: '/students' }, { label: 'Group Assignments' }]
const PAGE_SIZE = 10
const NOT_ASSIGNED = 'none'

const seatsLeft = (group) => group.capacity - group.assigned
const sameCohort = (group, student) => group.major === student.major && group.semester === student.semester
const compareGroups = (a, b) => a.major.localeCompare(b.major) || a.semester - b.semester || a.group.localeCompare(b.group, 'en', { numeric: true })

// One study group: how full it is, and what the current selection would add.
function GroupCard({ group, adding }) {
  const published = group.status === TEMPLATE_STATUS.PUBLISHED
  const left = seatsLeft(group)
  return (
    <Card className="flex flex-col gap-2.5 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-small text-ink-muted">
          {group.major} {group.semester} · Group <b className="font-mono font-semibold text-ink-strong">{group.group}</b>
        </span>
        {!published ? (
          <Badge tone="neutral" dot={false}>
            Not published
          </Badge>
        ) : left <= 0 ? (
          <Badge tone="danger" dot={false}>
            Full
          </Badge>
        ) : (
          <Badge tone={left <= 5 ? 'warning' : 'success'} dot={false}>
            {left} left
          </Badge>
        )}
      </div>
      <p className="font-mono text-title font-semibold text-ink-strong">
        {group.assigned}
        {/* Seats are counted from the template's groups once it is published. */}
        <span className="font-sans text-small font-medium text-ink-muted">{group.capacity === null ? ' assigned' : ` of ${group.capacity} seats`}</span>
      </p>
      <Meter value={group.assigned} max={group.capacity ?? 0} label={`Seats taken in group ${group.group}`} />
      <p className="text-caption text-ink-muted">
        {adding > 0
          ? `${adding} selected would join`
          : !published
            ? 'Publish its template before assigning students'
            : group.daysOff.length
              ? `${group.daysOff.length > 1 ? 'Days off' : 'Day off'} ${group.daysOff.map(dayLabel).join(', ')}`
              : 'No day off'}
      </p>
    </Card>
  )
}

// Assigns or reassigns normal students to a standard schedule group (req 30).
// A student's processed schedule comes from the group's published template.
export default function GroupAssignmentsPage() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [selectedIds, setSelectedIds] = useState([])
  const [targetId, setTargetId] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [sort, setSort] = useState({ key: 'student', direction: 'asc' })

  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const termList = terms.data?.terms ?? []
  const term = termList.find((item) => item.id === params.get('term')) ?? termList.find((item) => item.active) ?? termList[0]
  const queryKey = ['group-assignments', term?.id]
  const assignments = useQuery({ queryKey, queryFn: () => getGroupAssignments(term.id), enabled: Boolean(term) })
  const groups = [...(assignments.data?.groups ?? [])].sort(compareGroups)
  const students = assignments.data?.students ?? []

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
  const clearFilters = () => setParams(term ? { term: term.id } : {}, { replace: true })

  const search = params.get('q') ?? ''
  const values = { major: params.get('major') ?? '', semester: params.get('semester') ?? '', group: params.get('group') ?? '' }
  const needle = search.trim().toLowerCase()
  const matching = students
    .filter((student) => !needle || `${student.fullName} ${student.studentId} ${student.email}`.toLowerCase().includes(needle))
    .filter((student) => !values.major || student.major === values.major)
    .filter((student) => !values.semester || String(student.semester) === values.semester)
    .filter((student) => !values.group || (values.group === NOT_ASSIGNED ? !student.group : student.group === values.group))
    .sort((a, b) => a.fullName.localeCompare(b.fullName) * (sort.direction === 'asc' ? 1 : -1))
  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const unassigned = students.filter((student) => !student.group).length
  const filtered = Boolean(needle || values.major || values.semester || values.group)

  // The selection, and the groups it could go to: a group takes students of
  // its own major and semester only.
  const selected = students.filter((student) => selectedIds.includes(student.id))
  const cohort = selected[0]
  const mixed = selected.some((student) => student.major !== cohort.major || student.semester !== cohort.semester)
  const targets = cohort && !mixed ? groups.filter((group) => sameCohort(group, cohort)) : []
  const target = targets.find((group) => group.templateId === targetId) ?? targets.find((group) => group.status === TEMPLATE_STATUS.PUBLISHED && seatsLeft(group) > 0) ?? targets[0]
  const joining = target ? selected.filter((student) => student.group !== target.group) : []
  const moving = joining.filter((student) => student.group)
  const blocker = !selected.length
    ? undefined
    : mixed
      ? 'Select students of one major and semester at a time'
      : !target
        ? `No schedule template exists for ${cohort.major} semester ${cohort.semester} yet`
        : target.status !== TEMPLATE_STATUS.PUBLISHED
          ? `The template of group ${target.group} is not published yet`
          : !joining.length
            ? `They are already in group ${target.group}`
            : // A student who moves may keep seats already held (a shared lecture), so the
              // server decides for those; first assignments each need a free seat.
              joining.length - moving.length > seatsLeft(target)
              ? `Group ${target.group} has only ${plural(seatsLeft(target), 'seat')} left`
              : undefined

  const assignment = useMutation({
    mutationFn: () => assignStudentsToGroup({ termId: term.id, templateId: target.templateId, students: joining }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data)
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      queryClient.invalidateQueries({ queryKey: ['offerings'] })
      toast.success(`${plural(joining.length, 'student')} ${moving.length === joining.length ? 'moved' : 'assigned'} to ${target.group}`, { description: "They now see the group's published schedule." })
      setSelectedIds([])
      setConfirming(false)
    },
    // The confirmation dialog shows the reason itself.
    onError: (error) => {
      // When only some students were refused, the others are assigned already.
      queryClient.invalidateQueries({ queryKey })
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      if (!confirming) toast.error("Couldn't assign the students", { description: error.message })
    },
  })

  const assign = () => {
    assignment.reset()
    // Moving someone out of a group changes the schedule they already have.
    if (moving.length) setConfirming(true)
    else assignment.mutate()
  }

  const toggle = (id, on) => setSelectedIds((current) => (on ? [...current, id] : current.filter((other) => other !== id)))
  const pageIds = rows.map((student) => student.id)
  const pageSelected = pageIds.filter((id) => selectedIds.includes(id)).length
  const togglePage = (on) => setSelectedIds((current) => (on ? [...new Set([...current, ...pageIds])] : current.filter((id) => !pageIds.includes(id))))

  const groupFilterOptions = [{ value: NOT_ASSIGNED, label: 'Not assigned' }, ...[...new Set(groups.map((group) => group.group))].map((group) => ({ value: group, label: group }))]
  const filters = [
    { key: 'major', label: 'Major', options: MAJORS },
    { key: 'semester', label: 'Semester', options: SEMESTERS.map((semester) => ({ value: String(semester), label: `Semester ${semester}` })) },
    { key: 'group', label: 'Group', options: groupFilterOptions },
  ]
  // The cards follow the major and semester filters, so they show the groups
  // that matter for the students in the table.
  const shownGroups = groups.filter((group) => (!values.major || group.major === values.major) && (!values.semester || String(group.semester) === values.semester))

  const columns = [
    {
      key: 'select',
      width: '44px',
      header: <Checkbox aria-label="Select all on this page" checked={pageIds.length > 0 && pageSelected === pageIds.length} indeterminate={pageSelected > 0 && pageSelected < pageIds.length} onChange={(event) => togglePage(event.target.checked)} />,
      render: (student) => <Checkbox aria-label={`Select ${student.fullName}`} checked={selectedIds.includes(student.id)} onChange={(event) => toggle(student.id, event.target.checked)} />,
    },
    {
      key: 'student',
      header: 'Student',
      sortable: true,
      render: (student) => (
        <span className="flex items-center gap-3 py-1.5">
          <Avatar name={student.fullName} />
          <span className="flex min-w-0 flex-col">
            <span className="font-medium text-ink-strong">{student.fullName}</span>
            <span className="text-caption text-ink-muted">{student.email}</span>
          </span>
        </span>
      ),
    },
    { key: 'studentId', header: 'ID', mono: true },
    { key: 'major', header: 'Major' },
    { key: 'semester', header: 'Semester', align: 'right', mono: true },
    {
      key: 'group',
      header: 'Current group',
      render: (student) =>
        student.group ? (
          <Badge tone="success" dot={false} className="font-mono">
            {student.group}
          </Badge>
        ) : (
          <Badge tone="neutral">Not assigned</Badge>
        ),
    },
  ]

  const loading = terms.isPending || (Boolean(term) && assignments.isPending)

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Group Assignments"
        meta={['Normal students get the published template of their group', students.length ? `${plural(unassigned, 'student')} ${unassigned === 1 ? 'has' : 'have'} no group` : null]}
        actions={
          <label className="flex items-center gap-2 text-small font-medium text-ink-strong">
            Term
            <Select
              className="w-48"
              value={term?.id ?? ''}
              disabled={!termList.length}
              options={termList.map((item) => ({ value: item.id, label: item.active ? `${item.name} (active)` : item.name }))}
              onChange={(event) => {
                setSelectedIds([])
                setParams({ term: event.target.value }, { replace: true })
              }}
            />
          </label>
        }
      />

      {loading ? (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true" aria-label="Loading the groups">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-34 w-full rounded-lg" />
          ))}
        </div>
      ) : shownGroups.length ? (
        <section aria-label="Study groups" className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          {shownGroups.map((group) => (
            <GroupCard key={group.templateId} group={group} adding={target?.templateId === group.templateId && !blocker ? joining.length : 0} />
          ))}
        </section>
      ) : !assignments.error && !terms.error ? (
        <Alert
          tone="warning"
          icon="alert"
          title="There are no study groups to assign to."
          action={
            <Button size="sm" to="/schedule-templates">
              Schedule Templates
            </Button>
          }
        >
          A group exists once it has a schedule template{filtered ? ' for this major and semester' : ''}. Create and publish one first.
        </Alert>
      ) : null}

      <FilterBar search={{ value: search, onChange: (text) => setParam('q', text), placeholder: 'Search by name, ID or email' }} filters={filters} values={values} onChange={setParam} onClear={clearFilters} />

      <DataTable
        caption="Normal students and their study groups"
        columns={columns}
        rows={rows}
        loading={loading}
        error={terms.error ?? assignments.error}
        errorTitle="Couldn't load the students and groups"
        onRetry={() => (terms.error ? terms.refetch() : assignments.refetch())}
        sort={sort}
        onSortChange={setSort}
        page={page}
        pageSize={PAGE_SIZE}
        total={matching.length}
        onPageChange={(next) => setParam('page', next > 1 ? String(next) : '')}
        empty={
          filtered
            ? {
                title: 'No students match these filters',
                description: 'Try removing a filter or changing the search.',
                action: (
                  <Button size="sm" icon="x" onClick={clearFilters}>
                    Clear all filters
                  </Button>
                ),
              }
            : { icon: 'users', title: 'No normal students yet', description: 'Students appear here once their accounts exist for this term.' }
        }
      />

      {selected.length ? (
        <div role="region" aria-label="Assign the selected students" className="sticky bottom-4 z-10 flex animate-rise flex-wrap items-center gap-3 rounded-lg bg-graphite-900 px-4 py-3 text-body text-white shadow-lg">
          <span className="rounded-full bg-ember-600 px-2 font-mono text-caption font-semibold">{selected.length}</span>
          <span>{selected.length === 1 ? 'student' : 'students'} selected</span>
          <Button variant="dark" size="sm" className="text-side-muted" onClick={() => setSelectedIds([])}>
            Clear selection
          </Button>
          <span className="flex-1" />
          {blocker ? <span className="text-small text-side-muted">{blocker}</span> : null}
          {targets.length ? (
            <Select
              aria-label="Assign to group"
              className="w-64"
              value={target.templateId}
              options={targets.map((group) => ({
                value: group.templateId,
                label: group.status !== TEMPLATE_STATUS.PUBLISHED ? `${group.group} · template not published` : `${group.group} · ${plural(Math.max(0, seatsLeft(group)), 'seat')} left`,
              }))}
              onChange={(event) => setTargetId(event.target.value)}
            />
          ) : null}
          <Button variant="primary" loading={assignment.isPending && !confirming} disabledReason={blocker} onClick={assign}>
            {target && joining.length ? `${moving.length === joining.length ? 'Move' : 'Assign'} ${joining.length} to ${target.group}` : 'Assign to group'}
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming}
        tone="default"
        icon="swap"
        title={target ? `Move ${plural(moving.length, 'student')} to group ${target.group}?` : ''}
        description={
          moving.length === joining.length
            ? `Their schedule changes to the published template of ${target?.group}, in place of their current group's.`
            : `${plural(moving.length, 'student')} already ${moving.length === 1 ? 'has' : 'have'} a group; their schedule changes to the published template of ${target?.group}. The other ${joining.length - moving.length} will be assigned for the first time.`
        }
        confirmLabel={`Assign ${joining.length} to ${target?.group}`}
        loading={assignment.isPending}
        error={assignment.error?.message}
        onCancel={() => {
          setConfirming(false)
          assignment.reset()
        }}
        onConfirm={() => assignment.mutate()}
      >
        {moving.length ? (
          <ul className="flex flex-col gap-1 text-small text-ink">
            {moving.slice(0, 6).map((student) => (
              <li key={student.id}>
                {student.fullName}: <span className="font-mono">{student.group}</span> to <span className="font-mono">{target?.group}</span>
              </li>
            ))}
            {moving.length > 6 ? <li className="text-ink-muted">and {moving.length - 6} more</li> : null}
          </ul>
        ) : null}
      </ConfirmDialog>
    </>
  )
}

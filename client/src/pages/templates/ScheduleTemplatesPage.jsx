import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Meter from '../../components/ui/Meter.jsx'
import Select from '../../components/ui/Select.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getTerms } from '../../services/offeringService.js'
import { deleteTemplate, getTemplates } from '../../services/templateService.js'
import { formatRelative, plural } from '../../utils/formatters.js'
import { MAJORS, SEMESTERS, TEMPLATE_STATUS, statusOptions } from '../../utils/statuses.js'
import { templateName } from '../../utils/templates.js'
import { weekSummary } from '../../utils/timetable.js'

const BREADCRUMBS = [{ label: 'Setup' }, { label: 'Schedule Templates' }]
const PAGE_SIZE = 10

const FILTERS = [
  { key: 'major', label: 'Major', options: MAJORS },
  { key: 'semester', label: 'Semester', options: SEMESTERS.map((semester) => ({ value: String(semester), label: `Semester ${semester}` })) },
  { key: 'status', label: 'Status', options: statusOptions(TEMPLATE_STATUS) },
]

const SORTERS = {
  template: (a, b) => a.major.localeCompare(b.major) || a.semester - b.semester || a.group.localeCompare(b.group, 'en', { numeric: true }),
  updatedAt: (a, b) => new Date(a.updatedAt) - new Date(b.updatedAt),
}

// Standard schedule templates of a term, one per major, semester and study
// group (reqs 28, 29). Each opens in the template editor.
export default function ScheduleTemplatesPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // Term, search, filters and page live in the URL, so the editor's Back link
  // returns to the same list.
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState({ key: 'template', direction: 'asc' })
  const [deleting, setDeleting] = useState(null)

  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const termList = terms.data?.terms ?? []
  const term = termList.find((item) => item.id === params.get('term')) ?? termList.find((item) => item.active) ?? termList[0]
  const templates = useQuery({ queryKey: ['schedule-templates', term?.id], queryFn: () => getTemplates(term.id), enabled: Boolean(term) })

  const removal = useMutation({
    mutationFn: (template) => deleteTemplate(template.id),
    onSuccess: (_, template) => {
      queryClient.invalidateQueries({ queryKey: ['schedule-templates'] })
      setDeleting(null)
      toast.success(`Template for ${templateName(template)} deleted`)
    },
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
  const values = { major: params.get('major') ?? '', semester: params.get('semester') ?? '', status: params.get('status') ?? '' }
  const all = templates.data?.templates ?? []
  const needle = search.trim().toLowerCase()
  const matching = all
    .filter((template) => !needle || templateName(template).toLowerCase().includes(needle))
    .filter((template) => !values.major || template.major === values.major)
    .filter((template) => !values.semester || String(template.semester) === values.semester)
    .filter((template) => !values.status || template.status === values.status)
    .sort((a, b) => SORTERS[sort.key](a, b) * (sort.direction === 'asc' ? 1 : -1))
  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const published = all.filter((template) => template.status === TEMPLATE_STATUS.PUBLISHED).length
  const filtered = Boolean(needle || values.major || values.semester || values.status)
  const newTemplatePath = term ? `/schedule-templates/new?term=${term.id}` : '/schedule-templates/new'

  const clearFilters = () => setParams(term ? { term: term.id } : {}, { replace: true })

  const columns = [
    {
      key: 'template',
      header: 'Template',
      sortable: true,
      render: (template) => (
        <span className="font-medium text-ink-strong">
          {template.major} · Semester {template.semester} · Group <span className="font-mono">{template.group}</span>
        </span>
      ),
    },
    {
      key: 'slots',
      header: 'Slots placed',
      width: '220px',
      render: (template) => (
        <span className="flex items-center gap-2">
          <Meter className="flex-1" tone="neutral" value={template.sessions.length} max={template.requiredCount} label={`Slots placed for ${templateName(template)}`} />
          <span className="w-17 text-right font-mono text-caption">
            {template.sessions.length} of {template.requiredCount}
          </span>
        </span>
      ),
    },
    {
      key: 'daysOff',
      header: 'Days off',
      render: (template) => (template.sessions.length ? weekSummary(template.sessions).daysOff.join(', ') || 'None' : <span className="text-ink-muted">No slots placed</span>),
    },
    { key: 'assignedStudents', header: 'Students', align: 'right', mono: true },
    { key: 'status', header: 'Status', render: (template) => <StatusBadge status={template.status} /> },
    { key: 'updatedAt', header: 'Last update', sortable: true, render: (template) => <span className="text-ink-muted">{formatRelative(template.updatedAt)}</span> },
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      width: '60px',
      render: (template) => (
        // The row itself opens the template; the button must not.
        <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <Button
            variant="ghost"
            size="sm"
            icon="trash"
            iconOnly
            aria-label={`Delete the template for ${templateName(template)}`}
            disabledReason={template.assignedStudents > 0 ? `${plural(template.assignedStudents, 'student')} get their schedule from this template` : undefined}
            onClick={() => {
              removal.reset()
              setDeleting(template)
            }}
          />
        </span>
      ),
    },
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Schedule Templates"
        meta={[all.length ? `${published} of ${all.length} published` : null, "A normal student's schedule comes from their group's published template"]}
        actions={
          <>
            <label className="flex items-center gap-2 text-small font-medium text-ink-strong">
              Term
              <Select
                className="w-48"
                value={term?.id ?? ''}
                disabled={!termList.length}
                options={termList.map((item) => ({ value: item.id, label: item.active ? `${item.name} (active)` : item.name }))}
                onChange={(event) => setParams({ term: event.target.value }, { replace: true })}
              />
            </label>
            <Button variant="primary" icon="plus" to={newTemplatePath}>
              New template
            </Button>
          </>
        }
      />

      <FilterBar search={{ value: search, onChange: (text) => setParam('q', text), placeholder: 'Search by major or group' }} filters={FILTERS} values={values} onChange={setParam} onClear={clearFilters} />

      <DataTable
        caption={term ? `Schedule templates for ${term.name}` : 'Schedule templates'}
        columns={columns}
        rows={rows}
        loading={terms.isPending || (Boolean(term) && templates.isPending)}
        error={terms.error ?? templates.error}
        errorTitle="Couldn't load the schedule templates"
        onRetry={() => (terms.error ? terms.refetch() : templates.refetch())}
        skeletonRows={6}
        sort={sort}
        onSortChange={setSort}
        page={page}
        pageSize={PAGE_SIZE}
        total={matching.length}
        onPageChange={(next) => setParam('page', next > 1 ? String(next) : '')}
        onRowClick={(template) => navigate(`/schedule-templates/${template.id}`)}
        rowLabel={(template) => `Open the template for ${templateName(template)}`}
        empty={
          filtered
            ? {
                title: 'No templates match these filters',
                description: 'Try removing a filter or changing the search.',
                action: (
                  <Button size="sm" icon="x" onClick={clearFilters}>
                    Clear all filters
                  </Button>
                ),
              }
            : {
                icon: 'calendar',
                title: term ? `No templates for ${term.name} yet` : 'No academic terms yet',
                description: 'A template is the weekly schedule of one study group, built from the slots of published course offerings.',
                action: (
                  <Button size="sm" icon="plus" to={newTemplatePath}>
                    New template
                  </Button>
                ),
              }
        }
      />

      <Alert tone="locked" icon="info" title="Templates are built from published course offerings.">
        A slot count below the total means a course still has a lecture, tutorial or lab to place before the template can be published.
      </Alert>

      <ConfirmDialog
        open={Boolean(deleting)}
        title={deleting ? `Delete the template for ${templateName(deleting)}?` : ''}
        description={`The group's weekly schedule for ${term?.name} will be removed. The course offerings and their slots are not affected. This can't be undone.`}
        confirmLabel="Delete template"
        loading={removal.isPending}
        error={removal.error?.message}
        onCancel={() => {
          setDeleting(null)
          removal.reset()
        }}
        onConfirm={() => removal.mutate(deleting)}
      />
    </>
  )
}

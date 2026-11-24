import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Select from '../../components/ui/Select.jsx'
import { useToast } from '../../hooks/useToast.js'
import { getOfferings, getTerms, setOfferingPublication } from '../../services/offeringService.js'
import { INSTRUCTOR_TYPE_OPTIONS, hoursSummary, rosterGaps } from '../../utils/offerings.js'
import { PUBLICATION_STATUS, statusOptions } from '../../utils/statuses.js'
import OfferingDuplicationSection from './DuplicateOfferingsDialog.jsx'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'

const BREADCRUMBS = [{ label: 'Academics' }, { label: 'Course Offerings' }]
const { PUBLISHED, UNPUBLISHED } = PUBLICATION_STATUS

const FILTERS = [
  { key: 'status', label: 'Publication', options: statusOptions(PUBLICATION_STATUS) },
  {
    key: 'roster',
    label: 'Roster',
    options: [
      { value: 'complete', label: 'Complete' },
      { value: 'incomplete', label: 'Missing a category' },
    ],
  },
]

const SORTERS = {
  course: (a, b) => a.course.code.localeCompare(b.course.code),
}

const joinNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])

// Course offerings of one term, with publish and unpublish (reqs 22, 27).
export default function OfferingsPage() {
  const [pageSize, tableRef] = useTablePageSize()
  const toast = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // Term, search, filters and page live in the URL, so the Back link of an
  // offering returns to the same list.
  const [params, setParams] = useSearchParams()
  const [sort, setSort] = useState({ key: 'course', direction: 'asc' })
  const [unpublishing, setUnpublishing] = useState(null)

  const terms = useQuery({ queryKey: ['terms'], queryFn: getTerms })
  const termList = terms.data?.terms ?? []
  const term = termList.find((item) => item.id === params.get('term')) ?? termList.find((item) => item.active) ?? termList[0]
  const offerings = useQuery({ queryKey: ['offerings', term?.id], queryFn: () => getOfferings(term.id), enabled: Boolean(term) })

  const publication = useMutation({
    mutationFn: ({ offering, status }) => setOfferingPublication(offering.id, status),
    onSuccess: (_, { offering, status }) => {
      queryClient.invalidateQueries({ queryKey: ['offerings'] })
      setUnpublishing(null)
      toast.success(`${offering.course.code} ${status === PUBLISHED ? 'published' : 'unpublished'}`, { description: term.name })
    },
    // A refused unpublish is explained inside the dialog instead.
    onError: (error, { offering, status }) => {
      if (status === PUBLISHED) toast.error(`Couldn't publish ${offering.course.code}`, { description: error.message })
    },
  })

  const setParam = (key, value) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(key, value)
        else next.delete(key)
        if (key !== 'page') next.delete('page')
        if (key === 'term') next.delete('duplication')
        return next
      },
      { replace: true },
    )

  const search = params.get('q') ?? ''
  const values = { status: params.get('status') ?? '', roster: params.get('roster') ?? '' }
  // gaps: the categories the course needs and the roster doesn't have yet.
  const all = (offerings.data?.offerings ?? []).map((offering) => ({ ...offering, gaps: rosterGaps(offering.course, offering.instructors) }))
  const needle = search.trim().toLowerCase()
  const matching = all
    .filter((offering) => !needle || `${offering.course.code} ${offering.course.name}`.toLowerCase().includes(needle))
    .filter((offering) => !values.status || offering.status === values.status)
    .filter((offering) => !values.roster || (values.roster === 'complete') === !offering.gaps.length)
    .sort((a, b) => SORTERS[sort.key](a, b) * (sort.direction === 'asc' ? 1 : -1))
  const pageCount = Math.max(1, Math.ceil(matching.length / pageSize))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * pageSize, page * pageSize)
  const published = all.filter((offering) => offering.status === PUBLISHED).length
  const filtered = Boolean(needle || values.status || values.roster)
  const newOfferingPath = term ? `/offerings/new?term=${term.id}` : '/offerings/new'

  const clearFilters = () => setParams(term ? { term: term.id } : {}, { replace: true })

  const columns = [
    {
      key: 'course',
      header: 'Course',
      sortable: true,
      render: (offering) => (
        <span className="flex flex-col py-2">
          <span className="font-medium text-ink-strong">
            <span className="font-mono">{offering.course.code}</span> {offering.course.name}
          </span>
          <span className="text-caption text-ink-muted">{hoursSummary(offering.course) || 'No weekly hours'}</span>
        </span>
      ),
    },
    {
      key: 'instructors',
      header: 'Instructors',
      render: (offering) => (
        <span className="flex flex-wrap gap-1.5 py-2">
          {INSTRUCTOR_TYPE_OPTIONS.map(({ value: type }) => {
            const names = offering.instructors.filter((instructor) => instructor.type === type).map((instructor) => instructor.name)
            return names.length ? (
              <Badge key={type} tone="outline" dot={false}>
                {type}: {names[0]}
                {names.length > 1 ? ` +${names.length - 1}` : ''}
              </Badge>
            ) : null
          })}
        </span>
      ),
    },
    {
      key: 'roster',
      header: 'Roster',
      render: (offering) => (offering.gaps.length ? <Badge tone="warning">Needs {joinNames(offering.gaps)}</Badge> : <Badge tone="success">Complete</Badge>),
    },
    { key: 'status', header: 'Publication', render: (offering) => <StatusBadge status={offering.status} /> },
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      width: '120px',
      render: (offering) => {
        const busy = publication.isPending && publication.variables?.offering.id === offering.id
        return (
          // The row itself opens the offering; the button must not.
          <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
            {offering.status === PUBLISHED ? (
              <Button
                size="sm"
                onClick={() => {
                  // A publish that just failed must not show as this dialog's error.
                  publication.reset()
                  setUnpublishing(offering)
                }}
              >
                Unpublish
              </Button>
            ) : offering.duplicationBatchId ? (
              <Button size="sm" onClick={() => setParam('duplication', offering.duplicationBatchId)}>Review copy</Button>
            ) : (
              <Button size="sm" variant="dark" loading={busy} onClick={() => publication.mutate({ offering, status: PUBLISHED })}>
                Publish
              </Button>
            )}
          </span>
        )
      },
    },
  ]

  const closeDialog = () => {
    setUnpublishing(null)
    publication.reset()
  }

  return (
    <>
      <PageHeader
        breadcrumbs={BREADCRUMBS}
        title="Course Offerings"
        meta={[all.length ? `${published} of ${all.length} published` : null, 'Schedules are generated from published offerings only']}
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
            <Button variant="primary" icon="plus" to={newOfferingPath}>
              Add offering
            </Button>
          </>
        }
      />

      {term ? (
        <OfferingDuplicationSection key={term.id} term={term} terms={termList} openId={params.get('duplication')}
          onOpen={(id) => setParam('duplication', id)}
          onQueued={(targetId, batchId) => {
            if (targetId === term.id) setParam('duplication', batchId)
            else toast.success('Duplication queued', { description: 'Switch to the target term to process the copy.' })
          }} />
      ) : null}

      <FilterBar
        search={{ value: search, onChange: (text) => setParam('q', text), placeholder: 'Search by code or name' }}
        filters={FILTERS}
        values={values}
        onChange={setParam}
        onClear={clearFilters}
      />

      <DataTable
        caption={term ? `Course offerings for ${term.name}` : 'Course offerings'}
        columns={columns}
        rows={rows}
        loading={terms.isPending || (Boolean(term) && offerings.isPending)}
        error={terms.error ?? offerings.error}
        errorTitle="Couldn't load the course offerings"
        onRetry={() => (terms.error ? terms.refetch() : offerings.refetch())}
        skeletonRows={7}
        sort={sort}
        onSortChange={setSort}
        page={page}
        ref={tableRef}
        pageSize={pageSize}
        total={matching.length}
        onPageChange={(next) => setParam('page', next > 1 ? String(next) : '')}
        morph
        onRowClick={(offering) => navigate(`/offerings/${offering.id}`, { viewTransition: true })}
        rowLabel={(offering) => `Open ${offering.course.code} ${offering.course.name}`}
        empty={
          filtered
            ? {
                title: 'No offerings match these filters',
                description: 'Try removing a filter or changing the search.',
                action: (
                  <Button size="sm" icon="x" onClick={clearFilters}>
                    Clear all filters
                  </Button>
                ),
              }
            : {
                icon: 'layers',
                title: term ? `No offerings for ${term.name} yet` : 'No academic terms yet',
                description: term ? 'Add the first course offering of this term, with the instructors who teach it.' : 'Create an academic term first; offerings belong to a term.',
                action: term ? (
                  <Button size="sm" icon="plus" to={newOfferingPath}>
                    Add offering
                  </Button>
                ) : (
                  <Button size="sm" to="/terms">
                    Go to Academic Terms
                  </Button>
                ),
              }
        }
      />

      <Alert tone="locked" icon="info" title="Publish every offering of a term before its schedules are generated.">
        Once a coordinator has generated lecture schedules for a major and semester, no further offering can be published for it, and an offering those schedules use can't be unpublished or changed.
      </Alert>

      <ConfirmDialog
        open={Boolean(unpublishing)}
        tone="danger"
        icon="eye"
        title={unpublishing ? `Unpublish ${unpublishing.course.code} ${unpublishing.course.name}?` : ''}
        description={`It will be left out when schedules are generated for ${term?.name}. Its instructors are kept, and you can publish it again.`}
        confirmLabel="Unpublish offering"
        loading={publication.isPending}
        error={publication.error?.message}
        onCancel={closeDialog}
        onConfirm={() => publication.mutate({ offering: unpublishing, status: UNPUBLISHED })}
      />
    </>
  )
}

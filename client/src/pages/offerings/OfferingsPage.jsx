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
import { getOfferings, getTerms, setOfferingPublication } from '../../services/offeringService.js'
import { plural } from '../../utils/formatters.js'
import { eligibleMajors, groupCounts, seatTotals } from '../../utils/offerings.js'
import { PUBLICATION_STATUS, statusOptions } from '../../utils/statuses.js'

const BREADCRUMBS = [{ label: 'Academics' }, { label: 'Course Offerings' }]
const PAGE_SIZE = 10
const { PUBLISHED, UNPUBLISHED } = PUBLICATION_STATUS

// The Major filter is added on the page, from the majors of the term's offerings.
const FILTERS = [
  { key: 'status', label: 'Publication', options: statusOptions(PUBLICATION_STATUS) },
  {
    key: 'seats',
    label: 'Seats',
    options: [
      { value: 'free', label: 'Has free seats' },
      { value: 'full', label: 'Full' },
    ],
  },
]

const SORTERS = {
  course: (a, b) => a.course.code.localeCompare(b.course.code),
  seats: (a, b) => a.seats.assigned / (a.seats.capacity || 1) - b.seats.assigned / (b.seats.capacity || 1),
}

// What the line under the course name says about the offering.
function readiness(offering) {
  if (offering.status === PUBLISHED) return offering.seats.capacity ? `${plural(offering.seats.remaining, 'seat')} free` : 'No groups yet'
  return offering.publishBlockedReason ? `Not ready: ${offering.publishBlockedReason}` : 'Ready to publish'
}

// Course offerings of one term, with publish and unpublish (reqs 22, 27).
export default function OfferingsPage() {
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
        return next
      },
      { replace: true },
    )

  const search = params.get('q') ?? ''
  const values = { major: params.get('major') ?? '', status: params.get('status') ?? '', seats: params.get('seats') ?? '' }
  const all = (offerings.data?.offerings ?? []).map((offering) => ({ ...offering, seats: seatTotals(offering) }))
  const needle = search.trim().toLowerCase()
  const matching = all
    .filter((offering) => !needle || `${offering.course.code} ${offering.course.name}`.toLowerCase().includes(needle))
    .filter((offering) => !values.major || offering.eligibleGroups.some((group) => group.majorId === values.major))
    .filter((offering) => !values.status || offering.status === values.status)
    .filter((offering) => !values.seats || (values.seats === 'free') === offering.seats.remaining > 0)
    .sort((a, b) => SORTERS[sort.key](a, b) * (sort.direction === 'asc' ? 1 : -1))
  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE))
  const page = Math.min(pageCount, Math.max(1, Number(params.get('page')) || 1))
  const rows = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const majors = new Map(all.flatMap((offering) => offering.eligibleGroups.map((group) => [group.majorId, group.major])))
  const filters = [{ key: 'major', label: 'Major', options: [...majors].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)) }, ...FILTERS]
  const published = all.filter((offering) => offering.status === PUBLISHED).length
  const filtered = Boolean(needle || values.major || values.status || values.seats)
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
          <span className="text-caption text-ink-muted">{readiness(offering)}</span>
        </span>
      ),
    },
    { key: 'major', header: 'Major', render: (offering) => eligibleMajors(offering).join(', ') },
    {
      key: 'instructor',
      header: 'Instructor',
      render: (offering) => (
        <>
          {offering.instructors[0] ?? <span className="text-ink-muted">Not set</span>}
          {offering.instructors.length > 1 ? <span className="text-ink-muted"> +{offering.instructors.length - 1}</span> : null}
        </>
      ),
    },
    { key: 'groups', header: 'Groups', mono: true, render: (offering) => groupCounts(offering) || <span className="font-sans text-ink-muted">None yet</span> },
    {
      key: 'seats',
      header: 'Seats assigned',
      sortable: true,
      width: '220px',
      render: (offering) => (
        <span className="flex items-center gap-2">
          <Meter className="flex-1" value={offering.seats.assigned} max={offering.seats.capacity} label={`Seats assigned in ${offering.course.code}`} />
          <span className="w-17 text-right font-mono text-caption">
            {offering.seats.assigned} / {offering.seats.capacity}
          </span>
        </span>
      ),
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
            ) : (
              <Button size="sm" variant="dark" loading={busy} disabledReason={offering.publishBlockedReason ?? undefined} onClick={() => publication.mutate({ offering, status: PUBLISHED })}>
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
        meta={[all.length ? `${published} of ${all.length} published` : null, 'Only published offerings appear in schedule templates and student schedules']}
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

      <FilterBar
        search={{ value: search, onChange: (text) => setParam('q', text), placeholder: 'Search by code or name' }}
        filters={filters}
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
        pageSize={PAGE_SIZE}
        total={matching.length}
        onPageChange={(next) => setParam('page', next > 1 ? String(next) : '')}
        onRowClick={(offering) => navigate(`/offerings/${offering.id}`)}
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
                description: term ? 'Add the first course offering of this term, then its lecture, tutorial and lab groups.' : 'Create an academic term first; offerings belong to a term.',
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

      <Alert tone="locked" icon="info" title="Unpublishing hides an offering from new templates and draft schedules.">
        It is refused when students' active or processed schedules already use the offering.
      </Alert>

      <ConfirmDialog
        open={Boolean(unpublishing)}
        tone="danger"
        icon="eye"
        title={unpublishing ? `Unpublish ${unpublishing.course.code} ${unpublishing.course.name}?` : ''}
        description={`It will no longer be available to schedule templates and draft schedules for ${term?.name}. Its groups and slots are kept, and you can publish it again.`}
        confirmLabel="Unpublish offering"
        loading={publication.isPending}
        error={publication.error?.message}
        onCancel={closeDialog}
        onConfirm={() => publication.mutate({ offering: unpublishing, status: UNPUBLISHED })}
      />
    </>
  )
}

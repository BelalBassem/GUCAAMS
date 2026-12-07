import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import Select from '../../components/ui/Select.jsx'
import { LOST_FOUND_KEY } from '../../hooks/useLostFoundAccess.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'
import { getStaffClaims } from '../../services/lostFoundService.js'
import { formatDateTime, plural } from '../../utils/formatters.js'
import { CLAIM_DECISIONS, CLAIM_RESOLUTION_LABELS, LOST_FOUND_PATH, buildingLabel, canDecideClaim } from '../../utils/lostFound.js'
import { LOST_ITEM_CLAIM_STATUS, LOST_ITEM_STATUS, statusOptions } from '../../utils/statuses.js'
import ClaimDecisionDialog from './ClaimDecisionDialog.jsx'

const FILTER_KEYS = ['search', 'building']

// The claims queue (GET /lost-found/staff/claims). A building's worker sees
// their room's claims and accepts or rejects pending ones; a Coordinator reads
// every building and decides nothing. Pending claims show first, as on the
// server; the status, search, room and page live in the URL.
export default function StaffClaimsTab({ access }) {
  const [pageSize, tableRef, sizeReady] = useTablePageSize()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [deciding, setDeciding] = useState(null)
  const page = Math.max(1, Number(params.get('page')) || 1)
  const requested = params.get('status')
  const status = Object.values(LOST_ITEM_CLAIM_STATUS).includes(requested) ? requested : LOST_ITEM_CLAIM_STATUS.PENDING
  const filters = Object.fromEntries(FILTER_KEYS.filter((key) => params.get(key)).map((key) => [key, params.get(key)]))
  const severalBuildings = access.inventoryBuildings.length > 1
  const pendingView = status === LOST_ITEM_CLAIM_STATUS.PENDING

  const query = useQuery({
    queryKey: [LOST_FOUND_KEY, 'staff-claims', { ...filters, status, page, limit: pageSize }],
    queryFn: () => getStaffClaims({ ...filters, status, page, limit: pageSize }),
    enabled: sizeReady,
    placeholderData: (previous) => previous,
  })
  const data = query.data

  // Starts from the address bar, so two quick changes never undo each other.
  const setFilters = (changes) =>
    setParams(
      () => {
        const next = new URLSearchParams(window.location.search)
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value)
          else next.delete(key)
        }
        if (!('page' in changes)) next.delete('page')
        return next
      },
      { replace: true },
    )
  const clearAll = () => setParams({}, { replace: true })
  const openItem = (claim) =>
    claim.item && navigate(`${LOST_FOUND_PATH}/items/${encodeURIComponent(claim.item.id)}?${new URLSearchParams({ from: location.pathname + location.search })}`, { viewTransition: true })
  // A click on a button must not also open the row's item.
  const decide = (decision, claim) => (event) => {
    event.stopPropagation()
    setDeciding({ decision, claim })
  }
  const anyDecidable = (data?.claims ?? []).some((claim) => canDecideClaim(access, claim))

  const columns = [
    {
      key: 'student',
      header: 'Claimant',
      render: (row) => (
        <span className="flex flex-col py-1">
          <span className="font-medium text-ink-strong">{row.student.fullName ?? 'Unavailable student'}</span>
          <span className="font-mono text-caption text-ink-muted">{row.student.studentId}</span>
        </span>
      ),
    },
    {
      key: 'item',
      header: 'Item',
      render: (row) => (
        <span className="flex flex-col py-1">
          <span>
            <span className="mr-2 font-mono text-small font-medium text-ink-strong">{row.item?.inventoryReference}</span>
            {row.item?.name ?? 'Item no longer available'}
          </span>
          {row.item?.status ? <span className="text-caption text-ink-muted">Item {row.item.status === LOST_ITEM_STATUS.CLAIMED ? 'collected' : 'in the room'}</span> : null}
        </span>
      ),
    },
    ...(severalBuildings ? [{ key: 'building', header: 'Room', render: (row) => buildingLabel(row.building) }] : []),
    { key: 'requestedAt', header: 'Requested', mono: true, hideBelow: 'md', render: (row) => formatDateTime(row.requestedAt, '—') },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span className="flex flex-col items-start gap-0.5 py-1">
          <StatusBadge status={row.status} />
          {row.status !== LOST_ITEM_CLAIM_STATUS.PENDING && row.resolution ? <span className="text-caption text-ink-muted">{CLAIM_RESOLUTION_LABELS[row.resolution] ?? row.resolution}</span> : null}
        </span>
      ),
    },
    pendingView && anyDecidable
      ? {
          key: 'actions',
          header: 'Decision',
          srOnly: true,
          align: 'right',
          render: (row) =>
            canDecideClaim(access, row) ? (
              <span className="inline-flex gap-2">
                <Button size="sm" variant="danger-quiet" onClick={decide(CLAIM_DECISIONS.REJECT, row)}>
                  Reject
                </Button>
                <Button size="sm" variant="dark" icon="check" onClick={decide(CLAIM_DECISIONS.ACCEPT, row)}>
                  Accept
                </Button>
              </span>
            ) : null,
        }
      : {
          key: 'decision',
          header: 'Decision',
          hideBelow: 'lg',
          render: (row) =>
            row.decidedAt ? (
              <span className="flex flex-col py-1">
                <span>{row.decidedBy?.fullName ?? 'Lost & Found staff'}, {formatDateTime(row.decidedAt)}</span>
                {row.decisionNote ? <span className="text-caption text-ink-muted">{row.decisionNote}</span> : null}
              </span>
            ) : (
              <span className="text-ink-muted">{access.canDecide ? 'Awaiting decision' : 'Awaiting the room staff'}</span>
            ),
        },
  ]

  const filtered = Object.keys(filters).length > 0
  const statusLabel = statusOptions(LOST_ITEM_CLAIM_STATUS).find((option) => option.value === status)?.label.toLowerCase()

  return (
    <div className="flex flex-col gap-4">
      <FilterBar
        search={{ value: filters.search ?? '', onChange: (search) => setFilters({ search }), placeholder: 'Search student ID, name, item or reference' }}
        filters={severalBuildings ? [{ key: 'building', label: 'Room', options: access.inventoryBuildings.map((building) => ({ value: building, label: buildingLabel(building) })) }] : []}
        values={filters}
        onChange={(key, value) => setFilters({ [key]: value })}
        onClear={clearAll}
        active={!pendingView}
      >
        {/* No "any status": the server lists one status at a time, Pending by default. */}
        <span className="w-36">
          <Select
            size="sm"
            aria-label="Claim status"
            value={status}
            options={statusOptions(LOST_ITEM_CLAIM_STATUS)}
            onChange={(event) => setFilters({ status: event.target.value === LOST_ITEM_CLAIM_STATUS.PENDING ? '' : event.target.value })}
          />
        </span>
      </FilterBar>
      <DataTable
        ref={tableRef}
        caption={`Lost & Found claims with status ${statusLabel}, newest first`}
        toolbar={
          <span>
            {data?.total != null ? plural(data.total, `${statusLabel} claim`) : 'Claims'} in {severalBuildings && !filters.building ? 'the Lost & Found rooms' : buildingLabel(filters.building ?? access.inventoryBuildings[0])}
          </span>
        }
        columns={columns}
        rows={data?.claims ?? []}
        loading={query.isPending}
        error={query.error}
        errorTitle="Couldn't load the claims"
        onRetry={() => query.refetch()}
        empty={{
          icon: 'inbox',
          title: filtered ? 'No matching claims' : pendingView ? 'No pending claims' : `No ${statusLabel} claims`,
          description: filtered
            ? 'Change or clear the search to see more claims.'
            : pendingView
              ? 'Claims appear here when students request an item. Decide them when the student comes to the room.'
              : 'Decided claims stay here until their item passes its retention period.',
          action: filtered || !pendingView ? (
            <Button size="sm" icon="x" onClick={clearAll}>
              Clear all
            </Button>
          ) : null,
        }}
        page={data?.page ?? page}
        pageSize={data?.limit ?? pageSize}
        total={data?.total ?? 0}
        onPageChange={(next) => setFilters({ page: String(next) })}
        onRowClick={openItem}
        rowLabel={(row) => `Open ${row.item?.inventoryReference ?? ''} ${row.item?.name ?? 'item'}, claimed by ${row.student.fullName ?? 'a student'}`}
      />
      {deciding ? <ClaimDecisionDialog decision={deciding.decision} claim={deciding.claim} onClose={() => setDeciding(null)} /> : null}
    </div>
  )
}

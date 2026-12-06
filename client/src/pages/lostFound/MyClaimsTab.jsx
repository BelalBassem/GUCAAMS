import { useQuery } from '@tanstack/react-query'
import { useLocation, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import { LOST_FOUND_KEY } from '../../hooks/useLostFoundAccess.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'
import { getMyClaims } from '../../services/lostFoundService.js'
import { formatDateTime, plural } from '../../utils/formatters.js'
import { LOST_FOUND_PATH, LOST_FOUND_TABS, buildingLabel } from '../../utils/lostFound.js'
import { LOST_ITEM_CLAIM_STATUS, statusOptions } from '../../utils/statuses.js'

// What each status means for the student.
const NEXT_STEP = {
  [LOST_ITEM_CLAIM_STATUS.PENDING]: 'Bring proof of ownership to the room',
  [LOST_ITEM_CLAIM_STATUS.ACCEPTED]: 'Handed over to you',
  [LOST_ITEM_CLAIM_STATUS.REJECTED]: 'Not accepted',
}

// The student's own claims (GET /lost-found/claims/me), newest first. Only
// pending and rejected claims link to their item: an accepted item has been
// collected and is no longer listed.
export default function MyClaimsTab() {
  const [pageSize, tableRef, sizeReady] = useTablePageSize()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const status = params.get('status') ?? ''

  const query = useQuery({
    queryKey: [LOST_FOUND_KEY, 'my-claims', { status, page, limit: pageSize }],
    queryFn: () => getMyClaims({ status, page, limit: pageSize }),
    enabled: sizeReady,
    placeholderData: (previous) => previous,
  })
  const data = query.data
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
  const from = new URLSearchParams({ from: location.pathname + location.search })

  const columns = [
    {
      key: 'item',
      header: 'Item',
      render: (row) => (
        <span className="flex flex-col py-1">
          <span className="font-medium text-ink-strong">{row.item?.name ?? 'Item no longer available'}</span>
          <span className="text-caption text-ink-muted">{row.item?.categoryLabel}</span>
        </span>
      ),
    },
    { key: 'room', header: 'Collect from', render: (row) => (row.item?.roomBuilding ? `${buildingLabel(row.item.roomBuilding)} room` : '—') },
    { key: 'requestedAt', header: 'Requested', mono: true, hideBelow: 'md', render: (row) => formatDateTime(row.requestedAt, '—') },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span className="flex flex-col items-start gap-0.5 py-1">
          <StatusBadge status={row.status} />
          <span className="text-caption text-ink-muted">{NEXT_STEP[row.status]}</span>
        </span>
      ),
    },
    {
      key: 'decision',
      header: 'Staff response',
      hideBelow: 'lg',
      render: (row) =>
        row.decidedAt ? (
          <span className="flex flex-col py-1">
            <span className="font-mono text-small">{formatDateTime(row.decidedAt)}</span>
            {row.decisionNote ? <span className="text-caption text-ink-muted">{row.decisionNote}</span> : null}
          </span>
        ) : (
          <span className="text-ink-muted">Awaiting decision</span>
        ),
    },
    {
      key: 'open',
      header: 'Item page',
      srOnly: true,
      align: 'right',
      render: (row) =>
        row.item && row.status !== LOST_ITEM_CLAIM_STATUS.ACCEPTED ? (
          <Button size="sm" variant="ghost" iconRight="chevron-right" to={`${LOST_FOUND_PATH}/items/${encodeURIComponent(row.item.id)}?${from}`}>
            View item
          </Button>
        ) : null,
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      <FilterBar
        filters={[{ key: 'status', label: 'Status', options: statusOptions(LOST_ITEM_CLAIM_STATUS) }]}
        values={{ status }}
        onChange={(key, value) => setFilters({ [key]: value })}
        onClear={clearAll}
      />
      <DataTable
        ref={tableRef}
        caption="Your Lost & Found claims, newest first"
        toolbar={<span>{data?.total != null ? plural(data.total, 'claim') : 'Claims'}</span>}
        columns={columns}
        rows={data?.claims ?? []}
        loading={query.isPending}
        error={query.error}
        errorTitle="Couldn't load your claims"
        onRetry={() => query.refetch()}
        empty={{
          icon: 'inbox',
          title: status ? 'No claims with this status' : "You haven't requested any items",
          description: status ? 'Choose another status or clear the filter.' : 'When you find your item in Browse items, open it and choose Request claim.',
          action: status ? (
            <Button size="sm" icon="x" onClick={clearAll}>
              Clear all
            </Button>
          ) : (
            <Button size="sm" icon="search" to={`${LOST_FOUND_PATH}/${LOST_FOUND_TABS.BROWSE}`}>
              Browse items
            </Button>
          ),
        }}
        page={data?.page ?? page}
        pageSize={data?.limit ?? pageSize}
        total={data?.total ?? 0}
        onPageChange={(next) => setFilters({ page: String(next) })}
      />
    </div>
  )
}

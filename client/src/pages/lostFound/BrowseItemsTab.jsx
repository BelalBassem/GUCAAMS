import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import Input from '../../components/ui/Input.jsx'
import { LOST_FOUND_KEY } from '../../hooks/useLostFoundAccess.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'
import { getAvailableItems } from '../../services/lostFoundService.js'
import { formatDate, plural } from '../../utils/formatters.js'
import { LOST_FOUND_PATH, buildingLabel, cairoToday, dateOnlyAsLocal, isDateOnly } from '../../utils/lostFound.js'

const FILTER_KEYS = ['search', 'building', 'category', 'foundBuilding', 'dateLost', 'sort']

// Students browse the items handed in to the Lost & Found rooms
// (GET /lost-found/items): FOUND items within their retention period only.
// "Lost on" sends dateLost; the server keeps items found on or after that day.
// No inventory reference or staff detail is ever shown here.
export default function BrowseItemsTab({ access }) {
  const [pageSize, tableRef, sizeReady] = useTablePageSize()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const filters = Object.fromEntries(FILTER_KEYS.filter((key) => params.get(key)).map((key) => [key, params.get(key)]))
  const today = cairoToday()
  const validDate = !filters.dateLost || (isDateOnly(filters.dateLost) && filters.dateLost <= today)

  const query = useQuery({
    queryKey: [LOST_FOUND_KEY, 'items', { ...filters, page, limit: pageSize }],
    queryFn: () => getAvailableItems({ ...filters, page, limit: pageSize }),
    enabled: sizeReady && validDate,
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
  const buildingOptions = access.buildings.map((building) => ({ value: building, label: buildingLabel(building) }))

  const columns = [
    {
      key: 'name',
      header: 'Item',
      render: (row) => (
        <span className="flex flex-col py-1">
          <span className="font-medium text-ink-strong">{row.name}</span>
          <span className="text-caption text-ink-muted">{row.categoryLabel}</span>
        </span>
      ),
    },
    { key: 'roomBuilding', header: 'Collect from', render: (row) => `${buildingLabel(row.roomBuilding)} room` },
    {
      key: 'foundBuilding',
      header: 'Found in',
      hideBelow: 'lg',
      render: (row) =>
        row.foundBuilding || row.locationDetails ? (
          <span className="flex flex-col py-1">
            <span>{row.foundBuilding ? buildingLabel(row.foundBuilding) : 'Building not recorded'}</span>
            {row.locationDetails ? <span className="text-caption text-ink-muted">{row.locationDetails}</span> : null}
          </span>
        ) : (
          <span className="text-ink-muted">Not recorded</span>
        ),
    },
    { key: 'dateFound', header: 'Found on', mono: true, hideBelow: 'md', render: (row) => (row.dateFound ? formatDate(dateOnlyAsLocal(row.dateFound)) : '—') },
    { key: 'dateReceived', header: 'Handed in', mono: true, sortable: true, render: (row) => formatDate(row.dateReceived, '—') },
    { key: 'myClaim', header: 'Your claim', render: (row) => (row.myClaim ? <StatusBadge status={row.myClaim.status} /> : <span className="text-ink-muted">—</span>) },
  ]

  const filtered = Object.keys(filters).some((key) => key !== 'sort')
  const total = data?.total

  return (
    <div className="flex flex-col gap-4">
      <FilterBar
        search={{ value: filters.search ?? '', onChange: (search) => setFilters({ search }), placeholder: 'Search item name, description or category' }}
        filters={[
          { key: 'building', label: 'Room', options: buildingOptions },
          { key: 'category', label: 'Category', options: access.categories },
          { key: 'foundBuilding', label: 'Found in', options: buildingOptions },
        ]}
        values={filters}
        onChange={(key, value) => setFilters({ [key]: value })}
        onClear={clearAll}
        active={Boolean(filters.dateLost)}
      >
        <label className="flex items-center gap-2">
          <span className="text-small font-medium text-ink">Lost on</span>
          <span className="w-38">
            <Input size="sm" type="date" max={today} invalid={!validDate} value={filters.dateLost ?? ''} onChange={(event) => setFilters({ dateLost: event.target.value })} />
          </span>
        </label>
      </FilterBar>
      <DataTable
        ref={tableRef}
        caption="Items in the Lost & Found rooms"
        toolbar={
          <span>
            {total != null ? plural(total, 'item') : 'Items'} waiting to be collected
            {filters.dateLost && validDate ? `, found on or after ${formatDate(dateOnlyAsLocal(filters.dateLost))}` : ''}
          </span>
        }
        columns={columns}
        rows={validDate ? (data?.items ?? []) : []}
        loading={query.isPending && validDate}
        error={query.error}
        errorTitle="Couldn't load the items"
        onRetry={() => query.refetch()}
        sort={{ key: 'dateReceived', direction: filters.sort === 'oldest' ? 'asc' : 'desc' }}
        onSortChange={(sort) => setFilters({ sort: sort.direction === 'asc' ? 'oldest' : '' })}
        empty={{
          icon: 'search',
          title: !validDate ? 'Check the date you lost it' : filtered ? 'No matching items' : 'No items waiting to be collected',
          description: !validDate
            ? 'Enter a real date, today or earlier.'
            : filtered
              ? 'Try fewer filters or an earlier date. New items are listed as soon as the room registers them, so check again later.'
              : 'Items handed in to the Lost & Found rooms appear here.',
          action: filtered ? (
            <Button size="sm" icon="x" onClick={clearAll}>
              Clear all
            </Button>
          ) : null,
        }}
        page={data?.page ?? page}
        pageSize={data?.limit ?? pageSize}
        total={data?.total ?? 0}
        onPageChange={(next) => setFilters({ page: String(next) })}
        morph
        onRowClick={(row) => navigate(`${LOST_FOUND_PATH}/items/${encodeURIComponent(row.id)}?${new URLSearchParams({ from: location.pathname + location.search })}`, { viewTransition: true })}
        rowLabel={(row) => `Open ${row.name}`}
      />
    </div>
  )
}

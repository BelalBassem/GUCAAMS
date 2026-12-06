import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import DateRangeFilter from '../../components/DateRangeFilter.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Button from '../../components/ui/Button.jsx'
import { LOST_FOUND_KEY } from '../../hooks/useLostFoundAccess.js'
import { useTablePageSize } from '../../hooks/useTablePageSize.js'
import { getStaffItems } from '../../services/lostFoundService.js'
import { isValidDateRange } from '../../utils/dateRange.js'
import { formatDate, plural } from '../../utils/formatters.js'
import { LOST_FOUND_PATH, buildingLabel } from '../../utils/lostFound.js'
import { LOST_ITEM_STATUS, statusOptions } from '../../utils/statuses.js'
import RegisterItemDialog from './RegisterItemDialog.jsx'

const FILTER_KEYS = ['search', 'status', 'category', 'building', 'academicTermId', 'academicYear', 'fromDate', 'toDate']

// Staff inventory and claimed-item history (GET /lost-found/staff/items). A
// building's worker sees their own room and can register items; a Coordinator
// sees every building, read-only. Inventory references are shown here only.
// Search, filters and the page live in the URL, so the Back link from an item
// restores them.
export default function InventoryTab({ access }) {
  const [pageSize, tableRef, sizeReady] = useTablePageSize()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const [registering, setRegistering] = useState(false)
  const page = Math.max(1, Number(params.get('page')) || 1)
  const filters = Object.fromEntries(FILTER_KEYS.filter((key) => params.get(key)).map((key) => [key, params.get(key)]))
  const range = { from: filters.fromDate ?? '', to: filters.toDate ?? '' }
  const validRange = isValidDateRange(range)
  const severalBuildings = access.inventoryBuildings.length > 1

  const query = useQuery({
    queryKey: [LOST_FOUND_KEY, 'staff-items', { ...filters, page, limit: pageSize }],
    queryFn: () => getStaffItems({ ...filters, page, limit: pageSize }),
    enabled: sizeReady && validRange,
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

  const termOptions = (data?.terms ?? []).map((term) => ({ value: term.id, label: term.name ?? 'Unnamed term' }))
  if (filters.academicTermId && !termOptions.some((option) => option.value === filters.academicTermId)) termOptions.push({ value: filters.academicTermId, label: 'Selected term' })
  const yearOptions = (data?.academicYears ?? []).map((year) => ({ value: year, label: year }))
  if (filters.academicYear && !yearOptions.some((option) => option.value === filters.academicYear)) yearOptions.push({ value: filters.academicYear, label: filters.academicYear })

  const filterList = [
    { key: 'status', label: 'Status', options: statusOptions(LOST_ITEM_STATUS) },
    { key: 'category', label: 'Category', options: access.categories },
    ...(severalBuildings ? [{ key: 'building', label: 'Room', options: access.inventoryBuildings.map((building) => ({ value: building, label: buildingLabel(building) })) }] : []),
    { key: 'academicTermId', label: 'Term', options: termOptions },
    { key: 'academicYear', label: 'Academic year', options: yearOptions },
  ]

  const columns = [
    { key: 'inventoryReference', header: 'Reference', mono: true, width: '7rem', copy: 'inventory reference' },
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
    ...(severalBuildings ? [{ key: 'roomBuilding', header: 'Room', render: (row) => buildingLabel(row.roomBuilding) }] : []),
    { key: 'dateReceived', header: 'Received', mono: true, render: (row) => formatDate(row.dateReceived, '—') },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span className="flex flex-col items-start gap-0.5 py-1">
          <StatusBadge status={row.status} />
          {row.pendingClaimCount ? <span className="text-caption text-ink-muted">{plural(row.pendingClaimCount, 'pending claim')}</span> : null}
        </span>
      ),
    },
    {
      key: 'claimedBy',
      header: 'Collected by',
      hideBelow: 'xl',
      render: (row) =>
        row.claimedBy ? (
          <span className="flex flex-col py-1">
            <span>{row.claimedBy.fullName ?? 'Unavailable student'}</span>
            <span className="font-mono text-caption text-ink-muted">{row.claimedBy.studentId}</span>
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
  ]

  const filtered = Object.keys(filters).length > 0
  const total = data?.total
  const registerButton = access.canRegister ? (
    <Button variant="primary" size="sm" icon="plus" onClick={() => setRegistering(true)}>
      Register item
    </Button>
  ) : null

  return (
    <div className="flex flex-col gap-4">
      <FilterBar
        search={{ value: filters.search ?? '', onChange: (search) => setFilters({ search }), placeholder: 'Search name, description or reference' }}
        filters={filterList}
        values={filters}
        onChange={(key, value) => setFilters({ [key]: value })}
        onClear={clearAll}
        active={Boolean(range.from || range.to)}
        moreActive={Number(Boolean(range.from || range.to))}
        more={<DateRangeFilter label="Received" value={range} onChange={(value) => setFilters({ fromDate: value.from, toDate: value.to })} />}
      />
      <DataTable
        ref={tableRef}
        caption="Lost & Found inventory, newest first"
        toolbar={
          <>
            <span>
              {total != null ? plural(total, 'item') : 'Items'} in {severalBuildings ? 'the Lost & Found rooms' : buildingLabel(access.inventoryBuildings[0])}
            </span>
            {registerButton}
          </>
        }
        columns={columns}
        rows={validRange ? (data?.items ?? []) : []}
        loading={query.isPending && validRange}
        error={query.error}
        errorTitle="Couldn't load the inventory"
        onRetry={() => query.refetch()}
        empty={{
          icon: 'inbox',
          title: !validRange ? 'Correct the received dates' : filtered ? 'No matching items' : 'No items registered yet',
          description: !validRange
            ? 'The start date must be on or before the end date.'
            : filtered
              ? 'Change or clear the search and filters to see more items.'
              : access.canRegister
                ? 'Register each item handed in to your room. Students can find it as soon as it is registered.'
                : 'Items appear here when the Lost & Found staff register them.',
          action: filtered ? (
            <Button size="sm" icon="x" onClick={clearAll}>
              Clear all
            </Button>
          ) : (
            registerButton
          ),
        }}
        page={data?.page ?? page}
        pageSize={data?.limit ?? pageSize}
        total={data?.total ?? 0}
        onPageChange={(next) => setFilters({ page: String(next) })}
        morph
        onRowClick={(row) => navigate(`${LOST_FOUND_PATH}/items/${encodeURIComponent(row.id)}?${new URLSearchParams({ from: location.pathname + location.search })}`, { viewTransition: true })}
        rowLabel={(row) => `Open ${row.inventoryReference} ${row.name}`}
      />
      {access.canRegister ? <RegisterItemDialog open={registering} onClose={() => setRegistering(false)} access={access} /> : null}
    </div>
  )
}

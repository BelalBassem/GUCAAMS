import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '../utils/cn.js'
import CopyText from './CopyText.jsx'
import { morphFrom } from '../utils/viewTransition.js'
import EmptyState from './EmptyState.jsx'
import ErrorState from './ErrorState.jsx'
import Icon from './ui/Icon.jsx'
import Skeleton from './ui/Skeleton.jsx'

const ALIGN = { left: 'text-left', right: 'text-right', center: 'text-center' }
// column.hideBelow: drop a secondary column on narrower screens so the table fits.
const HIDE = { md: 'hidden md:table-cell', lg: 'hidden lg:table-cell', xl: 'hidden xl:table-cell', '2xl': 'hidden 2xl:table-cell' }

// Rows on one page of every list. Small enough that the table, its toolbar and
// the pager fit on a laptop screen under the page header and filters, so the
// pager is reachable without scrolling. Pages that page on the server send it
// as `limit`.
export const TABLE_PAGE_SIZE = 6

// Keeps the table inside its box and its rows even. Cells stay on one line
// while the table fits; if it would be wider than its box, it switches to
// wrapping (data-wrap) instead of scrolling sideways. Then every body row gets
// the height of the tallest one. Measured after each render and whenever the
// box's width changes.
function useFitTable() {
  const tableRef = useRef(null)
  useLayoutEffect(() => {
    const table = tableRef.current
    const box = table?.parentElement
    if (!table || !box) return undefined
    const fit = () => {
      const rows = [...(table.tBodies[0]?.rows ?? [])]
      for (const row of rows) row.style.height = ''
      table.dataset.wrap = 'false'
      if (table.scrollWidth > box.clientWidth + 1) table.dataset.wrap = 'true'
      const tallest = Math.max(0, ...rows.map((row) => row.getBoundingClientRect().height))
      if (tallest) for (const row of rows) row.style.height = `${Math.ceil(tallest)}px`
    }
    fit()
    let width = box.clientWidth
    const observer = new ResizeObserver(() => {
      if (box.clientWidth === width) return
      width = box.clientWidth
      fit()
    })
    observer.observe(box)
    return () => observer.disconnect()
  })
  return tableRef
}

function SortHeader({ column, sort, onSortChange }) {
  const active = sort?.key === column.key
  const direction = active ? sort.direction : null
  const next = active && direction === 'asc' ? 'desc' : 'asc'
  return (
    <button
      type="button"
      className={cn('inline-flex items-center gap-1 border-0 bg-transparent p-0 text-caption font-medium hover:text-ink-strong', active ? 'text-ink-strong' : 'text-ink-muted')}
      onClick={() => onSortChange?.({ key: column.key, direction: next })}
    >
      {column.header}
      <Icon
        name={direction === 'asc' ? 'arrow-up' : direction === 'desc' ? 'arrow-down' : 'sort'}
        size={12}
        className={active ? 'text-ink-strong' : 'text-line-control'}
      />
    </button>
  )
}

function Pager({ page, pageSize, total, onPageChange }) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(total, page * pageSize)

  // 1 ... 4 5 6 ... 20
  const pages = []
  for (let p = 1; p <= pageCount; p++) {
    if (p === 1 || p === pageCount || Math.abs(p - page) <= 1) pages.push(p)
    else if (pages[pages.length - 1] !== '…') pages.push('…')
  }

  const pageButton = 'grid h-control-sm min-w-control-sm place-items-center rounded-md border px-1.5 font-mono text-small font-medium disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-2.5 text-small text-ink-muted">
      <span>
        Showing {from.toLocaleString('en-US')}–{to.toLocaleString('en-US')} of {total.toLocaleString('en-US')}
      </span>
      <nav aria-label="Pagination" className="flex items-center gap-1">
        <button type="button" aria-label="Previous page" disabled={page <= 1} className={cn(pageButton, 'border-transparent bg-transparent text-ink hover:bg-surface-muted')} onClick={() => onPageChange(page - 1)}>
          <Icon name="chevron-left" size={14} />
        </button>
        {pages.map((p, index) =>
          p === '…' ? (
            <span key={`gap-${index}`} className="px-1">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              aria-current={p === page ? 'page' : undefined}
              className={cn(pageButton, p === page ? 'border-line-strong bg-surface text-ink-strong shadow-xs' : 'border-transparent bg-transparent text-ink hover:bg-surface-muted')}
              onClick={() => onPageChange(p)}
            >
              {p}
            </button>
          ),
        )}
        <button type="button" aria-label="Next page" disabled={page >= pageCount} className={cn(pageButton, 'border-transparent bg-transparent text-ink hover:bg-surface-muted')} onClick={() => onPageChange(page + 1)}>
          <Icon name="chevron-right" size={14} />
        </button>
      </nav>
    </div>
  )
}

/**
 * The table used by every list in the app. It draws its own loading, empty and
 * error states, so a page only passes data and state.
 *
 * columns: [{
 *   key,                      unique; also the sort key
 *   header,                   column title
 *   render?: (row) => node,   cell content; defaults to row[key]
 *   sortable?: boolean,
 *   align?: 'left' | 'right' | 'center',
 *   mono?: boolean,           Geist Mono, for IDs, codes and amounts
 *   width?: string,           CSS width
 *   srOnly?: boolean,         hide the header visually (actions column)
 *   hideBelow?: 'md' | 'lg' | 'xl' | '2xl'   hide a secondary column below that screen width
 *   copy?: boolean | string,  an ID or code that copies on click; a string names it
 *                             ("student ID"); copyValue?: (row) => text, default row[key]
 * }]
 * rows: array of objects;  rowKey: (row) => unique id
 *
 * loading: show skeleton rows (first load)
 * error + onRetry: show the error state with a Try again button
 * empty: { title, description, action, icon } shown when rows is []
 *
 * sort: { key, direction: 'asc' | 'desc' };  onSortChange(sort)
 * page, pageSize, total, onPageChange: pagination (page starts at 1). Use
 *   TABLE_PAGE_SIZE as the page size. Without onPageChange, a table with more
 *   than TABLE_PAGE_SIZE rows pages itself; pass paginate={false} to opt out.
 * onRowClick(row): makes rows clickable; they are also focusable and open with Enter
 * morph: the row opens a page (navigate with { viewTransition: true }); its avatar
 *   and name (the first cell's .font-medium or <strong>, or [data-morph-title])
 *   travel into that page's header
 * rowLabel(row): accessible name for a clickable row ("Open Youssef Adel")
 * selectedKey: highlights one row
 * rowTone(row): 'danger' | 'warning' to tint a row (for example CSV errors)
 * toolbar: node shown above the header row (result count, bulk actions)
 * footer: node shown under the rows (a total); label on the left, value on the right
 * caption: accessible description of the table
 * ref: the root element; give it the ref from useTablePageSize
 *
 * The table never scrolls sideways: cells wrap instead, and every row takes the
 * height of the tallest row on the page.
 */
export default function DataTable({
  columns,
  rows = [],
  rowKey = (row) => row.id,
  loading = false,
  error = null,
  onRetry,
  errorTitle,
  empty,
  sort,
  onSortChange,
  page,
  pageSize = TABLE_PAGE_SIZE,
  total,
  onPageChange,
  paginate = true,
  onRowClick,
  morph = false,
  rowLabel,
  selectedKey,
  rowTone,
  toolbar,
  footer,
  caption,
  dense = false,
  skeletonRows = TABLE_PAGE_SIZE,
  className,
  ref,
}) {
  const tableRef = useFitTable()
  // A list the page does not page itself is paged here, so it never runs past the screen.
  const [ownPage, setOwnPage] = useState(1)
  const selfPaged = paginate && !onPageChange && rows.length > TABLE_PAGE_SIZE
  const ownPageCount = Math.max(1, Math.ceil(rows.length / TABLE_PAGE_SIZE))
  const shownOwnPage = Math.min(ownPage, ownPageCount)
  const shownRows = selfPaged ? rows.slice((shownOwnPage - 1) * TABLE_PAGE_SIZE, shownOwnPage * TABLE_PAGE_SIZE) : rows

  // After the first load, the rows settle in once, a little staggered. Paging,
  // sorting and refetching never animate: the flag clears as soon as they have.
  const [wasLoading, setWasLoading] = useState(loading)
  const [settling, setSettling] = useState(false)
  if (wasLoading !== loading) {
    setWasLoading(loading)
    if (wasLoading && !loading) setSettling(true)
  }
  useEffect(() => {
    if (!settling) return undefined
    const timer = setTimeout(() => setSettling(false), 600)
    return () => clearTimeout(timer)
  }, [settling])

  const showEmpty = !loading && !error && rows.length === 0
  const showPager = !loading && !error && rows.length > 0 && (selfPaged || (onPageChange && total != null))

  return (
    <div ref={ref} className={cn('min-w-0 overflow-hidden rounded-lg border border-line bg-surface', className)}>
      {toolbar ? <div className="flex min-h-13 flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3 text-small text-ink-muted">{toolbar}</div> : null}

      {error ? (
        <ErrorState title={errorTitle} error={error} onRetry={onRetry} />
      ) : showEmpty ? (
        <EmptyState compact icon={empty?.icon ?? 'search'} title={empty?.title ?? 'Nothing to show'} description={empty?.description} action={empty?.action} />
      ) : (
        // relative: the sr-only header text is absolutely positioned and must stay inside this box.
        // Never scrolls sideways (see useFitTable); overflow-x-clip only guards against a cell that cannot shrink.
        <div className="relative overflow-x-clip">
          <table ref={tableRef} data-wrap="false" className="group/table w-full border-separate border-spacing-0 text-body" aria-busy={loading || undefined}>
            {caption ? <caption className="sr-only">{caption}</caption> : null}
            <thead>
              <tr>
                {columns.map((column) => {
                  const active = sort?.key === column.key
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      style={{ width: column.width }}
                      aria-sort={column.sortable ? (active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
                      className={cn(
                        'h-9.5 whitespace-nowrap border-b border-line bg-surface-sunken py-1.5 group-data-[wrap=true]/table:whitespace-normal px-3.5 text-caption font-medium text-ink-muted first:pl-5 last:pr-5',
                        ALIGN[column.align ?? 'left'],
                        HIDE[column.hideBelow],
                      )}
                    >
                      {column.srOnly ? <span className="sr-only">{column.header}</span> : column.sortable ? <SortHeader column={column} sort={sort} onSortChange={onSortChange} /> : column.header}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: Math.min(skeletonRows, pageSize) }, (_, index) => (
                    <tr key={index}>
                      {columns.map((column, columnIndex) => (
                        <td key={column.key} className={cn('border-b border-line px-3.5 first:pl-5 last:pr-5', dense ? 'h-10' : 'h-row', HIDE[column.hideBelow])}>
                          <Skeleton className={cn('h-3', columnIndex === 0 ? 'w-40' : 'w-20')} />
                        </td>
                      ))}
                    </tr>
                  ))
                : shownRows.map((row, rowIndex) => {
                    const key = rowKey(row)
                    const tone = rowTone?.(row)
                    const clickable = Boolean(onRowClick)
                    return (
                      <tr
                        key={key}
                        tabIndex={clickable ? 0 : undefined}
                        role={clickable ? 'link' : undefined}
                        aria-label={clickable ? rowLabel?.(row) : undefined}
                        aria-selected={selectedKey != null ? key === selectedKey : undefined}
                        className={cn(
                          'group',
                          clickable && 'cursor-pointer focus-visible:outline-offset-[-2px]',
                          key === selectedKey && 'bg-surface-muted',
                          tone === 'danger' && 'bg-crimson-50',
                          tone === 'warning' && 'bg-ochre-50',
                          settling && 'animate-row-in',
                        )}
                        style={settling ? { animationDelay: `${rowIndex * 40}ms` } : undefined}
                        onClick={
                          clickable
                            ? (event) => {
                                if (morph) morphFrom(event.currentTarget)
                                onRowClick(row)
                              }
                            : undefined
                        }
                        onKeyDown={
                          clickable
                            ? (event) => {
                                if (event.key !== 'Enter' || event.target !== event.currentTarget) return
                                if (morph) morphFrom(event.currentTarget)
                                onRowClick(row)
                              }
                            : undefined
                        }
                      >
                        {columns.map((column) => (
                          <td
                            key={column.key}
                            className={cn(
                              'border-b border-line px-3.5 py-1.5 text-ink transition-colors duration-150 first:pl-5 last:pr-5 group-last:border-b-0',
                              dense ? 'h-10' : 'h-row',
                              ALIGN[column.align ?? 'left'],
                              // One line while the table fits. In wrap mode text wraps at spaces and a
                              // secondary caption line (an email) may break anywhere; IDs and amounts never wrap.
                              'whitespace-nowrap',
                              column.mono
                                ? 'font-mono text-small font-medium'
                                : 'group-data-[wrap=true]/table:whitespace-normal group-data-[wrap=true]/table:break-words group-data-[wrap=true]/table:[&_.text-caption]:[overflow-wrap:anywhere]',
                              HIDE[column.hideBelow],
                              clickable && key !== selectedKey && !tone && 'group-hover:bg-surface-sunken',
                            )}
                          >
                            {column.copy && (column.copyValue ? column.copyValue(row) : row[column.key]) ? (
                              <CopyText
                                value={column.copyValue ? column.copyValue(row) : row[column.key]}
                                label={typeof column.copy === 'string' ? column.copy : column.header}
                                focusable={!clickable}
                              >
                                {column.render ? column.render(row) : row[column.key]}
                              </CopyText>
                            ) : column.render ? (
                              column.render(row)
                            ) : (
                              row[column.key]
                            )}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
            </tbody>
          </table>
        </div>
      )}

      {footer && !loading && !error && rows.length > 0 ? (
        <div className="flex min-h-row items-center justify-between gap-3 border-t border-line bg-surface-sunken px-5 text-body font-medium text-ink-strong">{footer}</div>
      ) : null}

      {showPager ? (
        selfPaged ? (
          <Pager page={shownOwnPage} pageSize={TABLE_PAGE_SIZE} total={rows.length} onPageChange={setOwnPage} />
        ) : (
          <Pager page={page} pageSize={pageSize} total={total} onPageChange={onPageChange} />
        )
      ) : null}
    </div>
  )
}

import { useLayoutEffect, useState } from 'react'
import { TABLE_PAGE_SIZE } from '../components/DataTable.jsx'

// Height a DataTable needs besides its rows: toolbar, header row, pager and
// the page's bottom padding.
const CHROME = 52 + 38 + 52 + 32
const MIN_ROWS = 3
const MAX_ROWS = 12
// The shortest a row can be (the h-row token); taller rows are measured.
const MIN_ROW_HEIGHT = 48

/**
 * How many rows fit on one page of a list, so the pager is on screen without
 * scrolling. Give the returned ref to the DataTable:
 *
 *   const [pageSize, tableRef, ready] = useTablePageSize()
 *   <DataTable ref={tableRef} pageSize={pageSize} ... />
 *
 * It measures where the table starts and how tall its rows are, again when the
 * window or the content above the table changes. `ready` turns true after the
 * first measurement; a list paged on the server waits for it before fetching,
 * so it asks for the right `limit` the first time.
 */
export function useTablePageSize() {
  const [node, setNode] = useState(null)
  const [size, setSize] = useState(TABLE_PAGE_SIZE)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    if (!node) return undefined
    // Rows only ever count as taller, so a page of short rows cannot grow the
    // page size and push the next page's taller rows off screen.
    let rowHeight = MIN_ROW_HEIGHT
    const measure = () => {
      const row = node.querySelector('tbody tr')
      if (row) rowHeight = Math.max(rowHeight, row.getBoundingClientRect().height)
      const top = node.getBoundingClientRect().top + window.scrollY
      const rows = Math.floor((window.innerHeight - top - CHROME) / rowHeight)
      setSize(Math.min(MAX_ROWS, Math.max(MIN_ROWS, rows)))
      setReady(true)
    }
    measure()
    // Content above the table (an alert, a note) changes its position.
    const observer = new ResizeObserver(measure)
    if (node.parentElement) observer.observe(node.parentElement)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [node])

  return [size, setNode, ready]
}

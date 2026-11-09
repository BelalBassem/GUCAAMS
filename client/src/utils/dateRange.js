// A from-to date range as components/DateRangeFilter.jsx edits it:
// { from: 'YYYY-MM-DD' | '', to: 'YYYY-MM-DD' | '' }. Either end may be empty.

// False only when both ends are set and the start is after the end.
export function isValidDateRange({ from, to } = {}) {
  return !from || !to || from <= to
}

// The local calendar day of a date or ISO string, as 'YYYY-MM-DD'.
function dayOf(value) {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

// Whether `value` (a date or ISO string) falls in the range, both ends
// included. An empty or invalid range matches everything, so a half-typed
// range never empties the list.
export function inDateRange(value, range = {}) {
  if (!isValidDateRange(range) || (!range.from && !range.to)) return true
  const day = value == null || value === '' ? null : dayOf(value)
  if (!day) return false
  return (!range.from || day >= range.from) && (!range.to || day <= range.to)
}

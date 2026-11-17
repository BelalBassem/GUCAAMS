import { useId } from 'react'
import { isValidDateRange } from '../utils/dateRange.js'
import Icon from './ui/Icon.jsx'
import Input from './ui/Input.jsx'

/**
 * A from-to date filter, placed in FilterBar's `children` slot:
 *
 * <FilterBar ...>
 *   <DateRangeFilter label="Submitted" value={range} onChange={setRange} />
 * </FilterBar>
 *
 * label: what the dates are ("Submitted", "Date")
 * value: { from, to } as 'YYYY-MM-DD', '' for an open end
 * onChange({ from, to }): either date changed
 *
 * A start after the end is flagged inline. Filter rows with
 * inDateRange(row.date, range) from utils/dateRange.js, which ignores an
 * invalid range. Keep the dates in the URL with the other filters, and clear
 * them in FilterBar's onClear.
 */
export default function DateRangeFilter({ label = 'Date', value = {}, onChange }) {
  const errorId = useId()
  const from = value.from ?? ''
  const to = value.to ?? ''
  const invalid = !isValidDateRange({ from, to })
  const describedBy = invalid ? errorId : undefined

  return (
    <div role="group" aria-label={`${label} between`} className="flex flex-wrap items-center gap-2">
      <span className="text-small font-medium text-ink">{label}</span>
      {/* The wrappers set the width: the control's own w-full would beat a width class passed to Input. */}
      <span className="w-38">
        <Input
          size="sm"
          type="date"
          aria-label={`${label} from`}
          aria-describedby={describedBy}
          invalid={invalid}
          value={from}
          max={to || undefined}
          onChange={(event) => onChange({ from: event.target.value, to })}
        />
      </span>
      <span className="text-small text-ink-muted">to</span>
      <span className="w-38">
        <Input
          size="sm"
          type="date"
          aria-label={`${label} to`}
          aria-describedby={describedBy}
          invalid={invalid}
          value={to}
          min={from || undefined}
          onChange={(event) => onChange({ from, to: event.target.value })}
        />
      </span>
      {invalid ? (
        <span id={errorId} className="flex items-center gap-1.5 text-caption text-crimson-ink">
          <Icon name="alert-circle" size={14} />
          The start date must be on or before the end date.
        </span>
      ) : null}
    </div>
  )
}

import { cn } from '../utils/cn.js'
import Button from './ui/Button.jsx'
import Icon from './ui/Icon.jsx'
import Input from './ui/Input.jsx'

function FilterSelect({ filter, value, onChange }) {
  const active = value != null && value !== ''
  return (
    <label
      className={cn(
        'relative inline-flex h-control-sm items-center gap-1.5 whitespace-nowrap rounded-full border pl-2.5 pr-7 text-small font-medium transition-colors duration-150',
        'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ember-600',
        active ? 'border-graphite-900 bg-graphite-900 text-white' : 'border-dashed border-line-control bg-surface text-ink hover:border-solid hover:bg-surface-sunken',
      )}
    >
      <Icon name={active ? 'filter' : 'plus'} size={14} className={active ? 'text-side-muted' : 'text-ink-muted'} />
      <span>{filter.label}</span>
      {active ? <span className="text-ember-300">{filter.options.find((o) => String(o.value) === String(value))?.label}</span> : null}
      <Icon name="chevron-down" size={12} className={cn('pointer-events-none absolute right-2.5', active ? 'text-side-muted' : 'text-ink-muted')} />
      {/* The real control sits invisibly on top, so the pill behaves like a native select. */}
      <select
        aria-label={filter.label}
        value={value ?? ''}
        onChange={(event) => onChange(filter.key, event.target.value)}
        className="absolute inset-0 w-full cursor-pointer appearance-none opacity-0"
      >
        <option value="">Any {filter.label.toLowerCase()}</option>
        {filter.options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Search box plus combinable filters, placed above a DataTable.
 *
 * search: { value, onChange(text), placeholder } or omit for no search box
 * filters: [{ key, label, options: [{ value, label }] }]
 * values: { [key]: value }   ('' or undefined means "any")
 * onChange(key, value): one filter changed
 * onClear(): reset search and every filter; the button shows only when
 *   something is set
 * children: extra controls on the right (a "My students" toggle, a DateRangeFilter)
 * active: true when one of those extra controls has a value, so "Clear all"
 *   shows for it too (for a date range: Boolean(range.from || range.to))
 *
 * Keep search text and filter values in the URL (useSearchParams), so the
 * in-app Back link restores them.
 */
export default function FilterBar({ search, filters = [], values = {}, onChange, onClear, active = false, children, className }) {
  const anySet = active || Boolean(search?.value) || filters.some((f) => values[f.key] != null && values[f.key] !== '')

  return (
    <div role="search" className={cn('flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-3 shadow-xs', className)}>
      {search ? (
        <div className="w-75 max-w-full">
          <Input
            size="sm"
            icon="search"
            type="search"
            aria-label={search.placeholder ?? 'Search'}
            placeholder={search.placeholder ?? 'Search'}
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
          />
        </div>
      ) : null}
      {search && filters.length ? <span aria-hidden="true" className="h-5 w-px bg-line" /> : null}
      {filters.map((filter) => (
        <FilterSelect key={filter.key} filter={filter} value={values[filter.key]} onChange={onChange} />
      ))}
      {children}
      {anySet && onClear ? (
        <Button variant="ghost" size="sm" icon="x" className="ml-auto" onClick={onClear}>
          Clear all
        </Button>
      ) : null}
    </div>
  )
}

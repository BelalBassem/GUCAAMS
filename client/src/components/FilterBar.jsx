import { Children, useEffect, useId, useRef, useState } from 'react'
import { cn } from '../utils/cn.js'
import Button from './ui/Button.jsx'
import Field from './ui/Field.jsx'
import Icon from './ui/Icon.jsx'
import Input from './ui/Input.jsx'
import Select from './ui/Select.jsx'

// At most this many filters sit in the bar; the rest go behind the Filters button.
export const MAX_VISIBLE_FILTERS = 3

const isSet = (value) => value != null && value !== ''

// Options may carry a `group`; grouped options are drawn under an <optgroup>,
// in the order the groups first appear. Ungrouped options come first.
function OptionList({ options }) {
  const loose = options.filter((option) => !option.group)
  const groups = [...new Set(options.filter((option) => option.group).map((option) => option.group))]
  const item = (option) => (
    <option key={option.value} value={option.value} disabled={option.disabled}>
      {option.label}
    </option>
  )
  return (
    <>
      {loose.map(item)}
      {groups.map((group) => (
        <optgroup key={group} label={group}>
          {options.filter((option) => option.group === group).map(item)}
        </optgroup>
      ))}
    </>
  )
}

function FilterSelect({ filter, value, onChange }) {
  const active = isSet(value)
  const selected = filter.options.find((o) => String(o.value) === String(value))
  return (
    <label
      className={cn(
        'relative inline-flex h-control-sm min-w-0 max-w-full items-center gap-1.5 whitespace-nowrap rounded-md border pl-2.5 pr-7 text-small font-medium transition-colors duration-150',
        'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ember-600',
        active ? 'border-graphite-900 bg-graphite-900 text-white' : 'border-line-strong bg-surface text-ink hover:border-line-control hover:bg-surface-sunken',
      )}
    >
      <Icon name={active ? 'filter' : 'plus'} size={14} className={active ? 'text-side-muted' : 'text-ink-muted'} />
      <span>{filter.label}</span>
      {active ? <span className="min-w-0 truncate text-side-ink">{selected?.shortLabel ?? selected?.label}</span> : null}
      <Icon name="chevron-down" size={12} className={cn('pointer-events-none absolute right-2.5', active ? 'text-side-muted' : 'text-ink-muted')} />
      {/* The real control sits invisibly on top, so the pill behaves like a native select.
          Its own colours are set: the open list is drawn with them, and an active pill's
          white text would otherwise make every option invisible on the list's white background. */}
      <select
        aria-label={filter.label}
        value={value ?? ''}
        onChange={(event) => onChange(filter.key, event.target.value)}
        className="absolute inset-0 w-full cursor-pointer appearance-none bg-surface text-ink opacity-0 [&_option]:bg-surface [&_option]:text-ink"
      >
        <option value="">Any {filter.label.toLowerCase()}</option>
        <OptionList options={filter.options} />
      </select>
    </label>
  )
}

// The Filters button and its panel: every filter that does not fit in the bar.
function FiltersMenu({ filters, values, onChange, more, activeCount }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef(null)
  const triggerRef = useRef(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const onKeyDown = (event) => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
  }

  return (
    <div ref={rootRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          'inline-flex h-control-sm items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-small font-medium transition-colors duration-150',
          activeCount ? 'border-graphite-900 bg-graphite-900 text-white' : 'border-line-strong bg-surface text-ink hover:border-line-control hover:bg-surface-sunken',
        )}
      >
        <Icon name="filter-lines" size={14} className={activeCount ? 'text-side-muted' : 'text-ink-muted'} />
        Filters
        {activeCount ? (
          <span className="grid h-4.5 min-w-4.5 place-items-center rounded-sm bg-white px-1 font-mono text-caption font-semibold text-graphite-900">
            <span className="sr-only">, </span>
            {activeCount}
            <span className="sr-only"> set</span>
          </span>
        ) : null}
      </button>
      {open ? (
        <div
          id={panelId}
          role="group"
          aria-label="More filters"
          className="absolute left-0 top-full z-30 mt-1.5 flex w-[min(25rem,calc(100vw-2rem))] flex-col gap-3 rounded-lg border border-line bg-surface p-4 shadow-md"
        >
          {filters.map((filter) => (
            <Field key={filter.key} label={filter.label}>
              {(props) => (
                <Select {...props} size="sm" value={values[filter.key] ?? ''} onChange={(event) => onChange(filter.key, event.target.value)}>
                  <option value="">Any {filter.label.toLowerCase()}</option>
                  <OptionList options={filter.options} />
                </Select>
              )}
            </Field>
          ))}
          {more}
          <div className="flex justify-end border-t border-line pt-3">
            <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Search box plus combinable filters, placed above a DataTable. Every page
 * draws the same bar: the search box first, at a fixed width, then the Filters
 * button (only when there are filters that do not fit), then at most three
 * filters, then "Clear all" on the right.
 *
 * search: { value, onChange(text), placeholder } or omit for no search box
 * filters: [{ key, label, options: [{ value, label, shortLabel?, group? }] }]
 *   The first ones fill the bar; the rest move into the Filters panel, so list
 *   the most used filters first. `group` puts an option under an <optgroup>;
 *   `shortLabel` is what the pill shows once the option is chosen.
 * values: { [key]: value }   ('' or undefined means "any")
 * onChange(key, value): one filter changed
 * onClear(): reset search and every filter; the button shows only when
 *   something is set
 * children: extra controls shown in the bar (a "My students" toggle, a
 *   DateRangeFilter). Each child takes one of the three places.
 * more: extra controls shown only inside the Filters panel (an Advisor
 *   picker, a DateRangeFilter). Giving it always shows the Filters button.
 * moreActive: how many of the `more` controls are set (a number or boolean),
 *   for the count on the Filters button
 * active: true when one of the extra controls has a value, so "Clear all"
 *   shows for it too (for a date range: Boolean(range.from || range.to))
 *
 * Keep search text and filter values in the URL (useSearchParams), so the
 * in-app Back link restores them.
 */
export default function FilterBar({ search, filters = [], values = {}, onChange, onClear, active = false, children, more, moreActive = 0, className }) {
  const inline = Children.toArray(children)
  const room = Math.max(0, MAX_VISIBLE_FILTERS - inline.length)
  const shown = filters.slice(0, room)
  const hidden = filters.slice(room)
  const hasMenu = hidden.length > 0 || Boolean(more)
  const hiddenCount = hidden.filter((filter) => isSet(values[filter.key])).length + Number(moreActive)
  const anySet = active || Boolean(search?.value) || filters.some((f) => isSet(values[f.key])) || Boolean(moreActive)

  return (
    <div role="search" className={cn('flex flex-wrap items-center gap-2', className)}>
      {search ? (
        // One width on every page, wide enough for the longest hint
        // ("Search student ID, Advisor name or GUC email"); full width on a phone.
        <div className="w-full sm:w-84">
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
      {hasMenu ? <FiltersMenu filters={hidden} values={values} onChange={onChange} more={more} activeCount={hiddenCount} /> : null}
      {(search || hasMenu) && (shown.length || inline.length) ? <span aria-hidden="true" className="hidden h-5 w-px bg-line sm:block" /> : null}
      {shown.map((filter) => (
        <FilterSelect key={filter.key} filter={filter} value={values[filter.key]} onChange={onChange} />
      ))}
      {inline}
      {anySet && onClear ? (
        <Button variant="ghost" size="sm" icon="x" className="ml-auto" onClick={onClear}>
          Clear all
        </Button>
      ) : null}
    </div>
  )
}

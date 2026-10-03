import { NavLink } from 'react-router-dom'
import { cn } from '../../utils/cn.js'

const TAB = 'relative inline-flex h-10.5 items-center gap-2 whitespace-nowrap border-0 bg-transparent px-3 text-body font-medium no-underline transition-colors duration-150'
const ACTIVE = 'text-ink-strong after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:rounded-t-sm after:bg-ember-600'
const IDLE = 'text-ink-muted hover:text-ink-strong'

function Count({ value }) {
  if (value == null) return null
  return <span className="rounded-full bg-surface-muted px-1.5 font-mono text-overline font-semibold text-ink">{value}</span>
}

/**
 * Tab bar.
 *
 * tabs: [{ key, label, count?, to? }]
 * - With `to` on the tabs, each tab is a link and the active one follows the URL
 *   (use this for the student detail hub, so Back restores the tab).
 * - Otherwise pass `value` and `onChange(key)` and keep the selection in state.
 */
export default function Tabs({ tabs, value, onChange, label, className }) {
  const linked = tabs.some((tab) => tab.to)

  if (linked) {
    return (
      <nav aria-label={label} className={cn('flex gap-1 overflow-x-auto border-b border-line', className)}>
        {tabs.map((tab) => (
          <NavLink key={tab.key} to={tab.to} className={({ isActive }) => cn(TAB, isActive ? ACTIVE : IDLE)}>
            {tab.label}
            <Count value={tab.count} />
          </NavLink>
        ))}
      </nav>
    )
  }

  return (
    <div role="tablist" aria-label={label} className={cn('flex gap-1 overflow-x-auto border-b border-line', className)}>
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={tab.key === value}
          className={cn(TAB, tab.key === value ? ACTIVE : IDLE)}
          onClick={() => onChange?.(tab.key)}
        >
          {tab.label}
          <Count value={tab.count} />
        </button>
      ))}
    </div>
  )
}

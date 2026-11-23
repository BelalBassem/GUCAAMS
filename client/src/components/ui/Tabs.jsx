import { useLayoutEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { NavLink } from 'react-router-dom'
import { cn } from '../../utils/cn.js'
import { markTransition, transitionTabs } from '../../utils/viewTransition.js'

const TAB = 'relative inline-flex h-10.5 items-center gap-2 whitespace-nowrap border-0 bg-transparent px-3 text-body font-medium no-underline transition-colors duration-150'
const ACTIVE = 'text-ink-strong'
const IDLE = 'text-ink-muted hover:text-ink-strong'
const BAR = 'pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-t-sm bg-ember-600 transition-[translate,width] duration-250 ease-out'

function Count({ value }) {
  if (value == null) return null
  return <span className="rounded-full bg-surface-muted px-1.5 font-mono text-overline font-semibold text-ink">{value}</span>
}

// One underline for the whole bar. It glides only when the active tab
// changes; first placement and resizes (a count or the web font arriving) are
// instant.
function useUnderline() {
  const listRef = useRef(null)
  const barRef = useRef(null)
  const lastActive = useRef(null)
  useLayoutEffect(() => {
    const list = listRef.current
    const bar = barRef.current
    if (!list || !bar) return undefined
    const place = (glide) => {
      const active = list.querySelector('[aria-selected="true"], [aria-current="page"]')
      bar.style.opacity = active ? '1' : '0'
      if (!active) return
      if (!glide) bar.style.transitionDuration = '0s'
      bar.style.width = `${active.offsetWidth - 24}px`
      bar.style.translate = `${active.offsetLeft + 12}px 0`
      if (!glide) {
        void bar.offsetWidth
        bar.style.transitionDuration = ''
      }
    }
    const active = list.querySelector('[aria-selected="true"], [aria-current="page"]')
    place(lastActive.current != null && active !== lastActive.current)
    lastActive.current = active
    const observer = new ResizeObserver(() => place(false))
    observer.observe(list)
    for (const tab of list.children) if (tab !== bar) observer.observe(tab)
    return () => observer.disconnect()
  })
  return [listRef, barRef]
}

/**
 * Tab bar.
 *
 * tabs: [{ key, label, count?, to? }]
 * - With `to` on the tabs, each tab is a link and the active one follows the URL
 *   (use this for the student detail hub, so Back restores the tab).
 * - Otherwise pass `value` and `onChange(key)` and keep the selection in state.
 *
 * Switching tabs slides the panel the way you moved, if the panel has the
 * class `vt-tab-panel` (one per page).
 */
export default function Tabs({ tabs, value, onChange, label, className }) {
  const linked = tabs.some((tab) => tab.to)
  const [listRef, barRef] = useUnderline()
  // Which way a tab is from the active one: 'forward' to the right, 'back' to the left.
  const directionTo = (index) => {
    const current = [...(listRef.current?.children ?? [])].findIndex((tab) => tab.matches('[aria-selected="true"], [aria-current="page"]'))
    return current === -1 || index === current ? '' : index > current ? 'forward' : 'back'
  }
  const bar = <span ref={barRef} aria-hidden="true" className={BAR} />

  if (linked) {
    return (
      <nav ref={listRef} aria-label={label} className={cn('relative flex gap-1 overflow-x-auto border-b border-line', className)}>
        {tabs.map((tab, index) => (
          <NavLink
            key={tab.key}
            to={tab.to}
            viewTransition
            onClick={() => markTransition({ dir: directionTo(index) })}
            className={({ isActive }) => cn(TAB, isActive ? ACTIVE : IDLE)}
          >
            {tab.label}
            <Count value={tab.count} />
          </NavLink>
        ))}
        {bar}
      </nav>
    )
  }

  return (
    <div ref={listRef} role="tablist" aria-label={label} className={cn('relative flex gap-1 overflow-x-auto border-b border-line', className)}>
      {tabs.map((tab, index) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={tab.key === value}
          className={cn(TAB, tab.key === value ? ACTIVE : IDLE)}
          onClick={() => {
            if (tab.key === value) return
            transitionTabs(directionTo(index), () => flushSync(() => onChange?.(tab.key)))
          }}
        >
          {tab.label}
          <Count value={tab.count} />
        </button>
      ))}
      {bar}
    </div>
  )
}

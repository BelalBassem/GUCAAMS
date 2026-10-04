import { useEffect, useRef } from 'react'
import { cn } from '../../utils/cn.js'

/**
 * Checkbox with an optional label.
 * indeterminate: "some selected" state for a select-all box.
 * Without children, pass aria-label.
 */
export default function Checkbox({ indeterminate = false, className, children, ...rest }) {
  const ref = useRef(null)

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])

  const box = (
    <input
      ref={ref}
      type="checkbox"
      className={cn(
        'peer size-4 shrink-0 cursor-pointer appearance-none rounded-sm border-[1.5px] border-line-control bg-surface',
        'transition-colors duration-150 ease-out checked:border-graphite-900 checked:bg-graphite-900',
        'indeterminate:border-graphite-900 indeterminate:bg-graphite-900 disabled:cursor-not-allowed disabled:opacity-50',
      )}
      {...rest}
    />
  )

  const mark = (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="pointer-events-none absolute left-0.5 top-0.5 hidden size-3 fill-none stroke-white stroke-[3.4] peer-checked:block peer-indeterminate:block"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {indeterminate ? <path d="M6 12h12" /> : <path d="M20 6 9 17l-5-5" />}
    </svg>
  )

  if (!children) {
    return (
      <span className={cn('relative inline-flex size-4', className)}>
        {box}
        {mark}
      </span>
    )
  }

  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2 text-body text-ink-strong', className)}>
      <span className="relative inline-flex size-4">
        {box}
        {mark}
      </span>
      {children}
    </label>
  )
}

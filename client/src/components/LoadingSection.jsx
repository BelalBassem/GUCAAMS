import { cn } from '../utils/cn.js'
import Skeleton from './ui/Skeleton.jsx'

// The skeleton drawn in place of what is coming.
function Shape({ shape, rows }) {
  if (shape === 'timetable') return <Skeleton className="h-64 w-full rounded-lg" />
  if (shape === 'card') {
    return (
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-3 w-80 max-w-full" />
        <Skeleton className="h-28 w-full rounded-lg" />
      </div>
    )
  }
  if (shape === 'list') {
    return (
      <ul className="flex flex-col divide-y divide-line">
        {Array.from({ length: rows }, (_, index) => (
          <li key={index} className="flex items-center gap-3 py-2.5 first:pt-0">
            <Skeleton className="h-8 w-8 shrink-0 rounded-md" />
            <span className="flex flex-1 flex-col gap-1.5">
              <Skeleton className={cn('h-3', index % 2 ? 'w-40' : 'w-56')} />
              <Skeleton className="h-2.5 w-28" />
            </span>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className={cn('h-3', ['w-64', 'w-80', 'w-48'][index % 3], 'max-w-full')} />
      ))}
    </div>
  )
}

/**
 * A part of a page that is still loading: a skeleton in the shape of what is
 * coming, and one line saying what is loading. The rest of the page stays
 * usable around it.
 *
 * It shows only when loading takes longer than 300 ms, so a fast load never
 * flashes it, and after 3 s it adds that the connection may be slow (CSS
 * .after-delay). Spinners and skeletons keep moving in Simple view: they say
 * something is loading.
 *
 * label: what is loading, as a sentence ("Loading request…")
 * shape: 'lines' (default) | 'card' | 'list' | 'timetable'
 * rows: lines or list rows (default 3)
 */
export default function LoadingSection({ label, shape = 'lines', rows = 3, className }) {
  return (
    <div role="status" aria-busy="true" className={cn('after-delay flex flex-col gap-3', className)}>
      <Shape shape={shape} rows={rows} />
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-muted">
        <span aria-hidden="true" className="inline-block size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" />
        {label}
        <span className="after-delay [--after:3s]">This is taking longer than usual; the connection may be slow.</span>
      </p>
    </div>
  )
}

import { cn } from '../../utils/cn.js'

/**
 * One labelled fact: a small muted label over its value. Put several inside a <dl>.
 *
 * <dl className="grid grid-cols-2 gap-4">
 *   <Detail label="Room" mono>C7.201</Detail>
 * </dl>
 *
 * mono: Geist Mono, for IDs, codes, times and rooms
 */
export default function Detail({ label, mono = false, className, children }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-0.5', className)}>
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className={cn('text-body text-ink-strong', mono && 'font-mono')}>{children}</dd>
    </div>
  )
}

import { cn } from '../utils/cn.js'

/**
 * A study group and tutorial as one two-part chip: [G1|T2]. Reads as
 * "G1 · T2" for screen readers and in copied text.
 *
 * pair: { groupNumber, tutorialNumber }
 * current: the student's own place (dark group part)
 */
export default function PairChip({ pair, current = false, className }) {
  if (!pair) return <span className="text-ink-muted">None</span>
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-stretch overflow-hidden rounded-sm border font-mono text-caption font-semibold', current ? 'border-graphite-900' : 'border-line-control', className)}>
      <span className={cn('flex items-center px-1.5', current ? 'bg-graphite-900 text-white' : 'bg-surface-muted text-ink-strong')}>G{pair.groupNumber}</span>
      <span className="sr-only"> · </span>
      <span className="flex items-center border-l border-inherit bg-surface px-1.5 text-ink-strong">T{pair.tutorialNumber ?? '?'}</span>
    </span>
  )
}

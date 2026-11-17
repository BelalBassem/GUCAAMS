import { cn } from '../../utils/cn.js'

const TONES = {
  neutral: 'bg-stone-50 text-stone-ink',
  warning: 'bg-ochre-50 text-ochre-ink',
  review: 'bg-surface font-semibold text-ink-strong ring-1 ring-inset ring-line-strong',
  ready: 'bg-tut-bg text-tut-ink',
  done: 'bg-graphite-900 text-white',
  success: 'bg-moss-50 text-moss-ink',
  danger: 'bg-crimson-50 text-crimson-ink',
  outline: 'bg-surface text-ink ring-1 ring-inset ring-line-strong',
}

// Small tag with square-ish corners, so a status never looks like a pill button. For workflow, request or account statuses use StatusBadge instead,
// which picks the tone and label from utils/statuses.js. The word carries the
// meaning; pass dot only for a live state that needs extra emphasis.
export default function Badge({ tone = 'neutral', dot = false, className, children }) {
  return (
    <span className={cn('inline-flex h-5.5 items-center gap-1.5 whitespace-nowrap rounded-sm px-1.5 text-caption font-medium', TONES[tone], className)}>
      {dot ? <span aria-hidden="true" className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  )
}

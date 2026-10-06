import { cn } from '../../utils/cn.js'

const TONES = {
  neutral: 'bg-stone-50 text-stone-ink',
  warning: 'bg-ochre-50 text-ochre-ink',
  review: 'bg-ember-50 text-ember-ink ring-1 ring-inset ring-ember-100',
  ready: 'bg-tut-bg text-tut-ink',
  done: 'bg-graphite-900 text-white',
  success: 'bg-moss-50 text-moss-ink',
  danger: 'bg-crimson-50 text-crimson-ink',
  outline: 'bg-surface text-ink ring-1 ring-inset ring-line-strong',
}

// Small pill. For workflow, request or account statuses use StatusBadge instead,
// which picks the tone and label from utils/statuses.js.
export default function Badge({ tone = 'neutral', dot = true, className, children }) {
  return (
    <span className={cn('inline-flex h-5.5 items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-caption font-medium', TONES[tone], className)}>
      {dot ? <span aria-hidden="true" className="size-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  )
}

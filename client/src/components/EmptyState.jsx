import { cn } from '../utils/cn.js'
import Icon from './ui/Icon.jsx'

/**
 * Shown where data would be when there is none.
 * Always say why it is empty and offer one way out.
 *
 * icon: icon name
 * title: "No students match these filters"
 * description: one or two sentences
 * action: a Button
 */
export default function EmptyState({ icon = 'inbox', title, description, action, compact = false, tone = 'neutral', className }) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : undefined}
      className={cn('flex flex-col items-center gap-1.5 text-center', compact ? 'px-4 py-7' : 'px-6 py-12', className)}
    >
      <span
        className={cn(
          'mb-2.5 grid size-12 place-items-center rounded-xl',
          tone === 'danger' ? 'bg-crimson-50 text-crimson-600' : 'bg-surface-muted text-ink-muted',
        )}
      >
        <Icon name={icon} size={20} />
      </span>
      <h3 className="text-section font-semibold text-ink-strong">{title}</h3>
      {description ? <p className="max-w-[380px] text-body text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-3 flex items-center gap-2">{action}</div> : null}
    </div>
  )
}

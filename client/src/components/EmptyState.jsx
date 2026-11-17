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
 * compact: one quiet line instead of a centred block. Use it for an empty
 *   table, tab, section or panel; keep the centred block for a page whose
 *   whole content is missing (no schedule yet, page not found).
 */
export default function EmptyState({ icon = 'inbox', title, description, action, compact = false, tone = 'neutral', className }) {
  const iconTone = tone === 'danger' ? 'text-crimson-600' : 'text-ink-muted'

  if (compact) {
    return (
      <div role={tone === 'danger' ? 'alert' : undefined} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-4', className)}>
        <Icon name={icon} className={cn('shrink-0', iconTone)} />
        <div className="min-w-0 flex-1">
          <h3 className="inline text-body font-medium text-ink-strong">{title}</h3>
          {description ? <p className="inline text-body text-ink-muted"> {description}</p> : null}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2">{action}</div> : null}
      </div>
    )
  }

  return (
    <div role={tone === 'danger' ? 'alert' : undefined} className={cn('flex flex-col items-center gap-1.5 px-6 py-12 text-center', className)}>
      <Icon name={icon} size={20} className={cn('mb-1.5', iconTone)} />
      <h3 className="text-section font-semibold text-ink-strong">{title}</h3>
      {description ? <p className="max-w-[380px] text-body text-ink-muted">{description}</p> : null}
      {action ? <div className="mt-3 flex items-center gap-2">{action}</div> : null}
    </div>
  )
}

import { cn } from '../../utils/cn.js'
import Icon from './Icon.jsx'

const TONES = {
  info: { box: 'bg-stone-50 text-stone-ink', icon: 'info' },
  success: { box: 'bg-moss-50 text-moss-ink', icon: 'check-circle' },
  warning: { box: 'bg-ochre-50 text-ochre-ink', icon: 'clock' },
  danger: { box: 'bg-crimson-50 text-crimson-ink', icon: 'alert' },
  locked: { box: 'bg-surface text-ink ring-1 ring-inset ring-line', icon: 'lock' },
}

/**
 * Inline message placed next to what it describes.
 *
 * tone: info | success | warning | danger | locked
 * title: bold lead ("The swap window is closed.")
 * action: node on the right (a small Button)
 * Use tone="danger" at the top of a form for server errors, and "locked" or
 * "warning" to explain why an action is disabled after a deadline.
 */
export default function Alert({ tone = 'info', title, icon, action, className, children }) {
  const config = TONES[tone]
  return (
    <div
      role={tone === 'danger' ? 'alert' : undefined}
      className={cn('flex items-start gap-2.5 rounded-md px-3.5 py-3 text-small', config.box, className)}
    >
      <Icon name={icon ?? config.icon} className="mt-px" />
      <p className="min-w-0 flex-1">
        {title ? <strong className="font-semibold">{title} </strong> : null}
        {children}
      </p>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}

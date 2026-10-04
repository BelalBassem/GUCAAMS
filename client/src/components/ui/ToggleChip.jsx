import { cn } from '../../utils/cn.js'
import Icon from './Icon.jsx'

/**
 * A chip that is on or off, for picking one or several options in a form
 * ("Prefer", "Avoid", "Day off"; group numbers).
 *
 * pressed / onChange(nextPressed): controlled state
 * icon: icon name shown before the label
 * mono: Geist Mono, for group numbers and codes
 * disabledReason: disables the chip and shows why
 */
export default function ToggleChip({ pressed = false, onChange, icon, mono = false, disabled = false, disabledReason, className, children, ...rest }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled || Boolean(disabledReason)}
      title={disabledReason}
      className={cn(
        'inline-flex h-control-sm select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-small font-medium',
        'transition-[background-color,border-color,color,transform] duration-150 ease-out active:scale-[0.97]',
        'disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100',
        pressed ? 'border-graphite-900 bg-graphite-900 text-white' : 'border-line-strong bg-surface text-ink hover:border-line-control hover:text-ink-strong',
        mono && 'font-mono',
        className,
      )}
      onClick={() => onChange?.(!pressed)}
      {...rest}
    >
      {icon ? <Icon name={icon} size={14} /> : null}
      {children}
      {disabledReason ? <span className="sr-only">. Unavailable: {disabledReason}</span> : null}
    </button>
  )
}

import { cn } from '../../utils/cn.js'
import { CONTROL_BASE, CONTROL_INVALID, CONTROL_SIZES, CONTROL_VALID } from './controlStyles.js'
import Icon from './Icon.jsx'

/**
 * Text input. Use inside <Field> so it gets a label and error.
 *
 * icon: icon name shown inside, on the left
 * mono: Geist Mono, for IDs, codes, times and amounts
 * invalid: red border (Field passes this)
 * suffix: node placed inside on the right (for example a show-password button)
 */
export default function Input({ size = 'md', icon, mono = false, invalid = false, suffix, className, type = 'text', ...rest }) {
  const input = (
    <input
      type={type}
      aria-invalid={invalid || undefined}
      className={cn(
        CONTROL_BASE,
        CONTROL_SIZES[size],
        invalid ? CONTROL_INVALID : CONTROL_VALID,
        icon ? 'pl-9' : 'pl-3',
        suffix ? 'pr-11' : 'pr-3',
        mono && 'font-mono',
        className,
      )}
      {...rest}
    />
  )

  if (!icon && !suffix) return input

  return (
    <span className="relative block">
      {icon ? <Icon name={icon} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-muted" /> : null}
      {input}
      {suffix ? <span className="absolute right-1 top-1/2 -translate-y-1/2">{suffix}</span> : null}
    </span>
  )
}

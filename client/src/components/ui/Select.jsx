import { cn } from '../../utils/cn.js'
import { CONTROL_BASE, CONTROL_INVALID, CONTROL_SIZES, CONTROL_VALID } from './controlStyles.js'
import Icon from './Icon.jsx'

/**
 * Native select, styled.
 *
 * options: [{ value, label, disabled? }]
 * placeholder: first, empty option ("Choose a major")
 */
export default function Select({ size = 'md', options = [], placeholder, invalid = false, className, children, ...rest }) {
  return (
    <span className={cn('relative block', className)}>
      <select
        aria-invalid={invalid || undefined}
        className={cn(CONTROL_BASE, CONTROL_SIZES[size], invalid ? CONTROL_INVALID : CONTROL_VALID, 'appearance-none pl-3 pr-9')}
        {...rest}
      >
        {placeholder ? <option value="">{placeholder}</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>
            {option.label}
          </option>
        ))}
        {children}
      </select>
      <Icon name="chevron-down" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-muted" />
    </span>
  )
}

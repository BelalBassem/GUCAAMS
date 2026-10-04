import { useId } from 'react'
import { cn } from '../../utils/cn.js'
import Icon from './Icon.jsx'

/**
 * Label, help text and error for one form control.
 *
 * <Field label="Credit hours" required error={errors.creditHours} help="1 to 8">
 *   {(props) => <Input {...props} value={value} onChange={...} />}
 * </Field>
 *
 * The render function receives { id, invalid, 'aria-describedby' } to spread on
 * the control, so the label, help and error are announced with it.
 */
export default function Field({ label, required = false, optional = false, help, error, className, children }) {
  const id = useId()
  const helpId = help ? `${id}-help` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [errorId, helpId].filter(Boolean).join(' ') || undefined
  const controlProps = { id, invalid: Boolean(error), 'aria-describedby': describedBy }

  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {label ? (
        <label htmlFor={id} className="flex items-center gap-1 text-small font-medium text-ink-strong">
          {label}
          {required ? (
            <span className="text-crimson-600" aria-hidden="true">
              *
            </span>
          ) : null}
          {optional ? <span className="font-normal text-ink-muted">(optional)</span> : null}
        </label>
      ) : null}
      {typeof children === 'function' ? children(controlProps) : children}
      {error ? (
        <p id={errorId} className="flex items-start gap-1.5 text-caption text-crimson-ink">
          <Icon name="alert-circle" size={14} className="mt-px" />
          <span>{error}</span>
        </p>
      ) : null}
      {help ? (
        <p id={helpId} className="text-caption text-ink-muted">
          {help}
        </p>
      ) : null}
    </div>
  )
}

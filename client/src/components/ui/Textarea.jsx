import { cn } from '../../utils/cn.js'
import { CONTROL_BASE, CONTROL_INVALID, CONTROL_VALID } from './controlStyles.js'

// Multi-line input. Pass maxLength to show a character counter.
export default function Textarea({ invalid = false, rows = 4, className, maxLength, value, ...rest }) {
  return (
    <span className="block">
      <textarea
        rows={rows}
        value={value}
        maxLength={maxLength}
        aria-invalid={invalid || undefined}
        className={cn(CONTROL_BASE, invalid ? CONTROL_INVALID : CONTROL_VALID, 'block resize-y px-3 py-2', className)}
        {...rest}
      />
      {maxLength ? (
        <span className="mt-1 block text-right font-mono text-caption text-ink-muted">
          {String(value ?? '').length} / {maxLength}
        </span>
      ) : null}
    </span>
  )
}

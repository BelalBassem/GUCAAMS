import { cn } from '../../utils/cn.js'

const TONES = {
  neutral: 'bg-graphite-600',
  warning: 'bg-ochre-600',
  danger: 'bg-crimson-600',
}

/**
 * Thin bar showing how much of something is used: seats assigned out of capacity.
 * Always put the numbers next to it; the bar alone says too little.
 *
 * value / max: the amount used and the total
 * tone: neutral | warning | danger; left out, it turns warning at 90% and danger when full
 * label: accessible name ("Seats assigned")
 */
export default function Meter({ value, max, tone, label, className }) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  const auto = ratio >= 1 ? 'danger' : ratio >= 0.9 ? 'warning' : 'neutral'
  return (
    <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className={cn('block h-1.5 min-w-12 overflow-hidden rounded-full bg-surface-muted', className)}>
      <span className={cn('block h-full origin-left rounded-full', TONES[tone ?? auto])} style={{ transform: `scaleX(${ratio})` }} />
    </span>
  )
}

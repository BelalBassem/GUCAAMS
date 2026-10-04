import { cn } from '../../utils/cn.js'

// Small inline wait indicator. For tables and cards on first load use Skeleton.
export default function Spinner({ size = 16, label = 'Loading', className }) {
  return (
    <span role="status" className={cn('inline-flex items-center', className)}>
      <span
        aria-hidden="true"
        className="inline-block animate-spin rounded-full border-2 border-current border-r-transparent"
        style={{ width: size, height: size }}
      />
      <span className="sr-only">{label}</span>
    </span>
  )
}

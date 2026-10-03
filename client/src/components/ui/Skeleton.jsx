import { cn } from '../../utils/cn.js'

// Shimmering placeholder. Size it with utilities: <Skeleton className="h-3 w-32" />
export default function Skeleton({ className }) {
  return <span aria-hidden="true" className={cn('skeleton h-2.5', className)} />
}

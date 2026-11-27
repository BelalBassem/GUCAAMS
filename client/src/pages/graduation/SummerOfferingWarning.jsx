import { cn } from '../../utils/cn.js'

export default function SummerOfferingWarning({ course, selected = false }) {
  if (course.summerOfferingConfirmed !== false) return null
  return (
    <span className={cn('inline-flex self-start rounded-sm px-1.5 py-0.5 text-caption font-medium',
      selected ? 'bg-white text-graphite-900' : 'bg-ochre-50 text-ochre-ink')}>
      Summer offering unconfirmed
    </span>
  )
}

import { cn } from '../utils/cn.js'

// The product mark: a 3x3 timetable grid with one ember cell.
export default function BrandMark({ light = false, large = false }) {
  return (
    <span
      aria-hidden="true"
      className={cn('grid shrink-0 grid-cols-3', large ? 'size-11 gap-[3px] rounded-[11px] p-[7px]' : 'size-7.5 gap-0.5 rounded-lg p-[5px]', light ? 'bg-surface-muted' : 'bg-graphite-700')}
    >
      {Array.from({ length: 9 }, (_, index) => (
        <i key={index} className={cn('rounded-[1.5px]', index === 2 ? (light ? 'bg-ember-600' : 'bg-ember-500') : light ? 'bg-line-strong' : 'bg-graphite-500')} />
      ))}
    </span>
  )
}

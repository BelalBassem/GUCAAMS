import { cn } from '../../utils/cn.js'
import { initials } from '../../utils/formatters.js'

// One neutral tint for everyone. No ember (the accent is for the primary action
// and active navigation), and not the timetable's tutorial or lab tints, which
// mean a session type.
const TINT = 'bg-surface-muted text-ink-strong'
const SIZES = { sm: 'size-6 text-[10px]', md: 'size-8 text-caption', lg: 'size-12 text-section', xl: 'size-16 rounded-2xl text-[20px]' }

// Initials on a neutral tile (the app has no photos).
export default function Avatar({ name = '', size = 'md', dark = false, className }) {
  const tint = dark ? 'bg-graphite-900 text-white' : TINT
  return (
    <span aria-hidden="true" data-avatar="" className={cn('inline-grid shrink-0 place-items-center rounded-full font-semibold tracking-wide', SIZES[size], tint, className)}>
      {initials(name)}
    </span>
  )
}

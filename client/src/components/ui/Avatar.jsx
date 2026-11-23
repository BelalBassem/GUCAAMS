import { cn } from '../../utils/cn.js'
import { initials } from '../../utils/formatters.js'

// No ember here: the accent is kept for the primary action and active navigation.
const TINTS = ['bg-surface-muted text-ink-strong', 'bg-tut-bg text-tut-ink', 'bg-lab-bg text-lab-ink']
const SIZES = { sm: 'size-6 text-[10px]', md: 'size-8 text-caption', lg: 'size-12 text-section', xl: 'size-16 rounded-2xl text-[20px]' }

// Initials on a tinted tile. The tint is derived from the name, so a person
// keeps the same colour everywhere.
export default function Avatar({ name = '', size = 'md', dark = false, className }) {
  const sum = [...name].reduce((total, char) => total + char.charCodeAt(0), 0)
  const tint = dark ? 'bg-graphite-900 text-white' : TINTS[sum % TINTS.length]
  return (
    <span aria-hidden="true" data-avatar="" className={cn('inline-grid shrink-0 place-items-center rounded-full font-semibold tracking-wide', SIZES[size], tint, className)}>
      {initials(name)}
    </span>
  )
}

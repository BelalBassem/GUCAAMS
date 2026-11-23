import { Link } from 'react-router-dom'
import { cn } from '../../utils/cn.js'
import Icon from './Icon.jsx'
import Spinner from './Spinner.jsx'

const BASE =
  'relative inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-md border font-medium no-underline ' +
  'transition-[background-color,border-color,color,box-shadow,translate,scale] duration-150 ease-out active:scale-[0.97] ' +
  'disabled:cursor-not-allowed disabled:active:scale-100 aria-disabled:cursor-not-allowed'

// Filled buttons turn neutral grey when disabled, so they never read as a soft,
// pressable version of themselves. Outline and ghost buttons fade instead.
const FILLED_DISABLED =
  'disabled:border-line disabled:bg-surface-muted disabled:text-ink-muted disabled:shadow-none aria-disabled:border-line aria-disabled:bg-surface-muted aria-disabled:text-ink-muted aria-disabled:shadow-none'
const FADED_DISABLED = 'disabled:opacity-50 aria-disabled:opacity-50'

const VARIANTS = {
  // The one ember button per page or dialog. It has a little depth and presses down when clicked.
  primary: `border-transparent bg-ember-600 text-white shadow-[0_2px_0_var(--color-ember-700)] hover:bg-ember-700 active:translate-y-0.5 active:scale-100 active:shadow-none ${FILLED_DISABLED}`,
  dark: `border-transparent bg-graphite-900 text-white hover:bg-graphite-700 ${FILLED_DISABLED}`,
  secondary: `border-line-strong bg-surface text-ink-strong hover:border-line-control hover:bg-surface-sunken ${FADED_DISABLED}`,
  ghost: `border-transparent bg-transparent text-ink hover:bg-surface-muted hover:text-ink-strong ${FADED_DISABLED}`,
  danger: `border-transparent bg-crimson-600 text-white hover:bg-crimson-ink ${FILLED_DISABLED}`,
  'danger-quiet': `border-line-strong bg-surface text-crimson-ink hover:border-crimson-300 hover:bg-crimson-50 ${FADED_DISABLED}`,
}

const SIZES = {
  sm: 'h-control-sm gap-1.5 px-2.5 text-small',
  md: 'h-control gap-2 px-3.5 text-body',
  lg: 'h-11 gap-2 px-4.5 text-section',
}

const ICON_ONLY = { sm: 'w-control-sm px-0', md: 'w-control px-0', lg: 'w-11 px-0' }

/**
 * Button, or a link that looks like one when `to` is given.
 *
 * variant: primary | dark | secondary | ghost | danger | danger-quiet
 * size: sm | md | lg
 * icon / iconRight: icon name shown before / after the label
 * iconOnly: square button; pass aria-label
 * loading: shows a spinner and blocks clicks
 * disabledReason: disables the button and shows why (title and screen-reader text)
 */
export default function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconRight,
  iconOnly = false,
  loading = false,
  disabled = false,
  disabledReason,
  to,
  type = 'button',
  className,
  children,
  ...rest
}) {
  const isDisabled = disabled || loading || Boolean(disabledReason)
  const classes = cn(BASE, VARIANTS[variant], SIZES[size], iconOnly && ICON_ONLY[size], className)
  const iconSize = size === 'sm' ? 14 : 16
  const content = (
    <>
      {loading ? <Spinner size={14} label="Working" /> : icon ? <Icon name={icon} size={iconSize} /> : null}
      {iconOnly ? null : children}
      {iconRight && !loading ? <Icon name={iconRight} size={iconSize} /> : null}
      {disabledReason ? <span className="sr-only">. Unavailable: {disabledReason}</span> : null}
    </>
  )

  if (to && !isDisabled) {
    return (
      <Link to={to} className={classes} {...rest}>
        {content}
      </Link>
    )
  }

  return (
    <button
      type={type}
      className={classes}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      title={disabledReason}
      {...rest}
    >
      {content}
    </button>
  )
}

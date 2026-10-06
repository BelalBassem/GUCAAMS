// Shared look of text inputs, selects and textareas.
export const CONTROL_BASE =
  'w-full rounded-md border bg-surface text-body text-ink-strong placeholder:text-ink-muted ' +
  'transition-[border-color,box-shadow] duration-150 ease-out ' +
  'focus:outline-none focus-visible:outline-none focus:ring-3 ' +
  'read-only:border-line read-only:bg-surface-sunken read-only:text-ink ' +
  'disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-muted disabled:text-ink-muted'

export const CONTROL_VALID = 'border-line-control hover:border-ink-muted focus:border-ember-600 focus:ring-ember-100'
export const CONTROL_INVALID = 'border-crimson-600 focus:border-crimson-600 focus:ring-crimson-50'

export const CONTROL_SIZES = {
  sm: 'h-control-sm text-small',
  md: 'h-control',
  lg: 'h-11',
}

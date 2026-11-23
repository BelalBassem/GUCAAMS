import { useIsFetching, useIsMutating } from '@tanstack/react-query'

/**
 * A quiet line in the top bar while the app has been waiting on the server for
 * more than 2.5 s ("Still loading" / "Still saving"), so a slow connection
 * never looks like a frozen page. It appears without a fade (CSS .after-delay)
 * and goes as soon as nothing is pending. On phones only the spinner shows;
 * screen readers hear the words.
 */
export default function SlowNetworkNotice() {
  const loading = useIsFetching()
  const saving = useIsMutating()
  if (!loading && !saving) return null
  const text = saving ? 'Still saving. The connection seems slow.' : 'Still loading. The connection seems slow.'
  return (
    <span role="status" className="after-delay inline-flex min-w-0 items-center gap-2 text-small text-ink-muted [--after:2.5s]">
      <span aria-hidden="true" className="inline-block size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent" />
      <span className="max-sm:sr-only truncate">{text}</span>
    </span>
  )
}

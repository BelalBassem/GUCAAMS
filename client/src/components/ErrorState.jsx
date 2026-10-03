import EmptyState from './EmptyState.jsx'
import Button from './ui/Button.jsx'

/**
 * Shown when loading data failed.
 *
 * title: "Couldn't load students"
 * error: the Error (its message is shown), or pass description
 * onRetry: re-runs the request (query.refetch)
 */
export default function ErrorState({ title = "Couldn't load this", error, description, onRetry, compact = false }) {
  return (
    <EmptyState
      tone="danger"
      icon="alert"
      compact={compact}
      title={title}
      description={description ?? error?.message ?? 'Something went wrong. Try again.'}
      action={
        onRetry ? (
          <Button size="sm" icon="refresh" onClick={onRetry}>
            Try again
          </Button>
        ) : null
      }
    />
  )
}

import { statusLabel } from '../utils/statuses.js'
import StatusBadge from './StatusBadge.jsx'

/**
 * Workflow statuses or blocking steps as badges.
 *
 * limit: show at most this many as badges and the rest as small comma-separated
 *   words below them, so a list row stays short while every status stays visible
 */
export default function WorkflowBadges({ values = [], empty = 'No active academic term', limit }) {
  if (!values.length) return <span className="text-ink-muted">{empty}</span>
  if (!limit || values.length <= limit) {
    return <span className="flex flex-wrap gap-1.5">{values.map((value) => <StatusBadge key={value} status={value} />)}</span>
  }
  const rest = values.slice(limit)
  return (
    <span className="flex flex-col items-start gap-1">
      <span className="flex flex-wrap gap-1.5">{values.slice(0, limit).map((value) => <StatusBadge key={value} status={value} />)}</span>
      {/* Each status in its own element, so it can be found on its own. */}
      <span className="whitespace-normal text-caption text-ink-muted">
        {rest.map((value, index) => (
          <span key={value}>
            {index ? ', ' : ''}
            <span>{statusLabel(value)}</span>
          </span>
        ))}
      </span>
    </span>
  )
}

import StatusBadge from './StatusBadge.jsx'

export default function WorkflowBadges({ values = [], empty = 'No active academic term' }) {
  return values.length ? <span className="flex flex-wrap gap-1.5">{values.map((value) => <StatusBadge key={value} status={value} />)}</span>
    : <span className="text-ink-muted">{empty}</span>
}

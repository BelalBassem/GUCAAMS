import { statusMeta } from '../utils/statuses.js'
import Badge from './ui/Badge.jsx'

// Shows any workflow, request, account, publication or term status with its
// word and tone from utils/statuses.js: <StatusBadge status={student.workflowStatus} />
export default function StatusBadge({ status, className }) {
  const meta = statusMeta(status)
  return (
    <Badge tone={meta.tone} className={className}>
      {meta.label}
    </Badge>
  )
}

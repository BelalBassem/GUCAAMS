import { useState } from 'react'
import { cn } from '../utils/cn.js'
import { statusMeta } from '../utils/statuses.js'
import Badge from './ui/Badge.jsx'

// Shows any workflow, request, account, publication or term status with its
// word and tone from utils/statuses.js: <StatusBadge status={student.workflowStatus} />
// When the status changes while the badge is on screen (after a decision), the
// new one rises into place. A badge that mounts with its status never moves.
export default function StatusBadge({ status, className }) {
  const meta = statusMeta(status)
  const [initial] = useState(status)
  return (
    <Badge key={status} tone={meta.tone} className={cn(status !== initial && 'animate-status-in', className)}>
      {meta.label}
    </Badge>
  )
}

import { statusLabel } from './statuses.js'

const code = (value) => String(value).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_')
const list = (values) => [...new Set(values.filter(Boolean).map(code))]

// An explicit empty list means no active-term state, not an invitation to
// replace the result with a fabricated "Not Started" status.
export function workflowFields(raw) {
  const workflowStatuses = list(raw.workflowStatuses ?? [raw.workflowStatus ?? raw.scheduleStatus])
  const blockingSteps = list(raw.blockingSteps ?? [raw.blockingStep])
  return {
    workflowStatuses, blockingSteps,
    workflowStatus: workflowStatuses[0] ?? null,
    scheduleStatus: workflowStatuses[0] ?? null,
    blockingStep: blockingSteps[0] ?? null,
    workflowUpdatedAt: raw.workflowUpdatedAt ?? raw.updatedAt ?? null,
    academicTerm: raw.academicTerm ?? null,
  }
}

export const workflowText = (values, empty = 'None') => values?.length ? values.map(statusLabel).join('; ') : empty

export const WORKFLOW_QUERY_KEYS = ['profile', 'students', 'student', 'advising-students', 'advising-filter-options', 'dashboard', 'schedule', 'my-courses']

export const invalidateWorkflow = (client) => Promise.all(WORKFLOW_QUERY_KEYS.map((name) => client.invalidateQueries({ queryKey: [name] })))

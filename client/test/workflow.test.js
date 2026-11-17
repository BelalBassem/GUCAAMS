import assert from 'node:assert/strict'
import test from 'node:test'
import { workflowFields, workflowText, invalidateWorkflow, WORKFLOW_QUERY_KEYS } from '../src/utils/workflow.js'

test('workflow adapters retain simultaneous conditions, explicit empty states and older scalar responses', () => {
  const fields = workflowFields({ workflowStatuses: ['DRAFT', 'PENDING_APPROVAL', 'DRAFT'], blockingSteps: ['PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE'] })
  assert.deepEqual(fields.workflowStatuses, ['DRAFT', 'PENDING_APPROVAL'])
  assert.deepEqual(fields.blockingSteps, ['PENDING_APPROVAL', 'AWAITING_PAYMENT_CHOICE'])
  assert.equal(workflowText(fields.blockingSteps), 'Pending Approval; Awaiting Payment Choice')
  assert.deepEqual(workflowFields({ workflowStatuses: [], scheduleStatus: 'Draft' }).workflowStatuses, [])
  assert.deepEqual(workflowFields({ scheduleStatus: 'Ready for Student Review', blockingStep: 'Pending Approval' }).workflowStatuses, ['READY_FOR_STUDENT_REVIEW'])
})

test('workflow mutations refresh every dependent view, including the independent course reader', async () => {
  const keys = []
  await invalidateWorkflow({ invalidateQueries: async ({ queryKey }) => { keys.push(queryKey[0]) } })
  assert.deepEqual(keys, WORKFLOW_QUERY_KEYS)
  assert.ok(keys.includes('my-courses') && keys.includes('student') && keys.includes('dashboard') && keys.includes('profile'))
})

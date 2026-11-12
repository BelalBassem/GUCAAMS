import test from 'node:test'
import assert from 'node:assert/strict'
import { toExtraHoursRequest } from '../src/utils/extraHours.js'
import { toBuilderResponse } from '../src/utils/advisingSchedule.js'

test('extra-hours adapter retains partial quotes, separate IDs, unpaid approval and decision history', () => {
  const result = toExtraHoursRequest({ _id: 'request', draftId: 'historical-draft', student: { _id: 'student' }, advisor: { id: 'advisor' },
    academicTerm: { _id: 'term', name: 'Winter 2026' }, status: 'APPROVED', isPaid: false, totalHours: 2, totalCost: 1600,
    courses: [{ courseId: 'course', offeringId: 'offering', creditHours: 4, hours: 2, pricePerHour: 800, subtotal: 1600 }],
    decision: { note: 'Agreed', decidedBy: { _id: 'coordinator' }, decidedAt: '2026-11-12' } })
  assert.equal(result.id, 'request'); assert.equal(result.draftId, 'historical-draft'); assert.equal(result.student.id, 'student')
  assert.equal(result.academicTerm.id, 'term'); assert.equal(result.courses[0].offeringId, 'offering')
  assert.equal(result.courses[0].hours, 2); assert.equal(result.courses[0].creditHours, 4)
  assert.equal(result.status, 'APPROVED'); assert.equal(result.isPaid, false); assert.equal(result.decision.decidedBy.id, 'coordinator')
})
test('builder retains server funding totals separately from nominal allowance', () => {
  const result = toBuilderResponse({ schedule: { _id: 'draft', courses: [] }, creditHours: {
    selected: 28, standard: 30, allowed: 32, extra: 2, approvedExtra: 3, unpaidExtra: 1, fundedSelected: 0, remaining: 4,
  } })
  assert.equal(result.creditHours.unpaidExtra, 1); assert.equal(result.creditHours.extra, 2)
  assert.equal(result.creditHours.fundedSelected, 0)
})

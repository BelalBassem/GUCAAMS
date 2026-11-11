import test from 'node:test'
import assert from 'node:assert/strict'
import {
  toBuilderResponse,
  toCourseOptions,
  toBuilderMeeting,
  requiredMeetings,
  componentProgress,
  proposedSlotIds,
  previewCourse,
} from '../src/utils/advisingSchedule.js'

const course = {
  courseId: 'catalogue',
  offeringId: 'offering',
  code: 'CSEN 601',
  name: 'Networks',
  lectureHours: 2,
  tutorialHours: 2,
  labHours: 2,
  creditHours: 6,
}
const meeting = (id, type = 'LECTURE', extra = {}) =>
  toBuilderMeeting(
    {
      slotId: id,
      offeringId: 'offering',
      componentType: type,
      day: 'monday',
      slot: 1,
      weekPattern: 'EVERY_WEEK',
      room: 'room-id',
      roomLocation: 'C5.101',
      ...extra,
    },
    course,
  )
test('builder adapters preserve separate identities, exact term preferences, physical rooms and server totals', () => {
  const raw = {
    schedule: { _id: 'draft', student: 'student', academicTerm: 'term', courses: [{ ...course, slots: [meeting('opaque:1')] }] },
    preferences: { note: 'Morning' },
    creditHours: { selected: 6, allowed: 24, extra: 0, remaining: 18 },
    validation: { valid: false, issues: [] },
  }
  const result = toBuilderResponse(raw)
  assert.equal(result.id, 'draft')
  assert.equal(result.studentId, 'student')
  assert.equal(result.revision, 0)
  assert.equal(result.status, 'DRAFT')
  assert.equal(result.sessions[0].id, 'opaque:1')
  assert.equal(result.sessions[0].courseId, 'catalogue')
  assert.equal(result.sessions[0].offeringId, 'offering')
  assert.equal(result.sessions[0].day, 'MON')
  assert.equal(result.sessions[0].room, 'C5.101')
  assert.equal(result.creditHours.allowed, 24)
  assert.equal(result.preferences.note, 'Morning')
  const mutation = toBuilderResponse({ ...raw, preferences: undefined })
  delete mutation.preferences
  assert.equal({ ...result, ...mutation }.preferences.note, 'Morning')
  assert.equal(Object.hasOwn(toBuilderResponse({ schedule: raw.schedule }), 'preferences'), false)
})
test('legacy courses without meetings remain incomplete and unavailable references are never invented', () => {
  const result = toBuilderResponse({
    schedule: { _id: 'draft', courses: [course, { ...course, offeringId: 'other', slots: [{ slotId: 'gone', unavailable: true }] }] },
  })
  assert.equal(result.courses.length, 2)
  assert.equal(result.sessions.length, 0)
  assert.equal(result.courses[1].slots[0].unavailable, true)
})
test('real option pools preserve elective quotas, substitutions and choice blocks', () => {
  const result = toCourseOptions({
    mandatory: [course],
    nonMandatory: [{ ...course, offeringId: 'next' }],
    elective: [{ ...course, offeringId: 'choice', blockNumber: 2 }],
    electiveRequirement: { remainingCount: 3, allowedSelectionCount: 2 },
  })
  assert.equal(result.mandatory[0].mandatory, true)
  assert.equal(result.nonMandatory[0].offeringId, 'next')
  assert.equal(result.elective[0].blockNumber, 2)
  assert.equal(result.electiveRequirement.remainingCount, 3)
})
test('component counts distinguish weekly and alternating meetings and hide zero-hour components', () => {
  assert.deepEqual(requiredMeetings(3), { weekly: 1, alternating: 1, total: 2 })
  assert.equal(requiredMeetings(undefined), null)
  const parts = componentProgress({ ...course, lectureHours: 3, tutorialHours: 0, labHours: 0 }, [
    meeting('weekly'),
    meeting('odd', 'LECTURE', { weekPattern: 'ODD_WEEKS' }),
  ])
  assert.equal(parts.length, 1)
  assert.equal(parts[0].complete, true)
  assert.equal(componentProgress(course, [meeting('one')])[0].complete, true)
  assert.equal(componentProgress(course, [meeting('one'), meeting('two')])[0].complete, false)
})
test('single meeting changes replace atomically while mixed-group multiple meetings use an explicit target', () => {
  const first = meeting('L-A')
  const tutorial = meeting('T-B', 'TUTORIAL')
  const newLecture = meeting('L-C')
  assert.deepEqual(proposedSlotIds(course, [first, tutorial], newLecture), ['T-B', 'L-C'])
  const multi = { ...course, lectureHours: 4 }
  assert.deepEqual(proposedSlotIds(multi, [first], newLecture), ['L-A', 'L-C'])
  assert.deepEqual(proposedSlotIds(multi, [first, newLecture, tutorial], meeting('L-D'), first.id), ['L-C', 'T-B', 'L-D'])
  assert.deepEqual(proposedSlotIds(course, [first], first), [])
})
test('optimistic meeting preview adds/removes the course without inventing credit policy or mutating confirmed state', () => {
  const confirmed = { courses: [], creditHours: { selected: 0, allowed: 24 } }
  const preview = previewCourse(confirmed, course, [meeting('L')])
  assert.equal(preview.courses.length, 1)
  assert.equal(confirmed.courses.length, 0)
  assert.equal(preview.creditHours, confirmed.creditHours)
  assert.equal(previewCourse(preview, course, []).sessions.length, 0)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { nextSession, WEEK_PATTERNS } from '../src/utils/timetable.js'

test('upcoming classes use Cairo time and the current teaching week', () => {
  const term = { teachingStart: '2026-11-28', teachingEnd: '2026-12-24' }
  const now = new Date('2026-12-09T09:00:00+02:00')
  const inProgress = { day: 'WED', slot: 1, room: 'H1' }
  const odd = { day: 'WED', slot: 2, room: 'C5.104', weekPattern: WEEK_PATTERNS.ODD_WEEKS }
  const even = { day: 'WED', slot: 2, room: 'C5.108', weekPattern: WEEK_PATTERNS.EVEN_WEEKS }
  const sessions = [inProgress, odd, even]
  assert.equal(nextSession(sessions, now, { term }).inProgress, true)
  assert.equal(nextSession(sessions, now, { term }).following, even)
  assert.equal(nextSession(sessions, now, { term, includeInProgress: false }).session, even)
})

test('alternating classes can be two weeks away and stay inside the teaching term', () => {
  const term = { teachingStart: '2026-11-28', teachingEnd: '2026-12-24' }
  const now = new Date('2026-12-09T10:30:00+02:00')
  const sessions = [{ day: 'WED', slot: 2, weekPattern: WEEK_PATTERNS.EVEN_WEEKS }]
  const options = { term, includeInProgress: false }
  assert.equal(nextSession(sessions, now, options).date.getDate(), 23)
  assert.equal(nextSession(sessions, now, { ...options, term: { ...term, teachingEnd: '2026-12-22' } }), null)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { campusPlaces } from '../src/pages/campus/campusPlaces.js'
import { buildings, floorsFor, placesOnFloor } from '../src/pages/campus/campusFloors.js'

test('every catalog place belongs to exactly one compartment and floor', () => {
  const listed = buildings.flatMap((building) => floorsFor(building).flatMap((level) => placesOnFloor(building, level)))
  assert.equal(listed.length, 243)
  assert.equal(new Set(listed.map(({ id }) => id)).size, 243)
  assert.equal(campusPlaces.filter(({ type, id }) => type && !['H20', 'H22'].includes(id)).length, 237)
  for (const id of ['B1.01', 'B6.0X1', 'B7.02', 'D4.01', ...Array.from({ length: 22 }, (_, i) => `H${i + 1}`)]) {
    assert.equal(listed.find((row) => row.id === id)?.level, 0, id)
  }
  assert.ok(placesOnFloor('B2', 2).some(({ id }) => id === 'B2.211'))
  assert.ok(placesOnFloor('C1', -1).some(({ id }) => id === 'library'))
  assert.ok(placesOnFloor('A', 1).some(({ building }) => building === 'A2'))
  assert.ok(placesOnFloor('A', 1).some(({ building }) => building === 'A6'))
})

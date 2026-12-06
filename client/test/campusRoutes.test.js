import assert from 'node:assert/strict'
import test from 'node:test'
import { campusPlaces } from '../src/pages/campus/campusPlaces.js'
import { campusRoute } from '../src/pages/campus/campusRoutes.js'
import { campusComplex, wingsInComplex } from '../src/pages/campus/campusFloors.js'

const place = (id) => campusPlaces.find((row) => row.id === id)

test('outdoor routes follow connected paths and reverse when endpoints swap', () => {
  const from = place('B2.211'), to = place('library')
  const route = campusRoute(from, to)
  assert.ok(route.path.length > 10)
  assert.deepEqual(route.steps.map(({ view }) => view?.level), [2, 0, undefined, 0, -1])
  assert.ok(route.steps.filter(({ view }) => view).every(({ path }) => path.length > 1))
  assert.match(route.steps[3].text, /level −1/)
  assert.deepEqual(campusRoute(to, from).path, [...route.path].reverse())
  assert.ok(campusRoute(place('H3'), place('A2.101')).path.length > 2)
  assert.ok(campusRoute(place('clinic'), to).path.length > 2)
})

test('same-wing directions use floor guidance and complex selection keeps every B wing', () => {
  const room = place('B2.211')
  assert.equal(campusRoute(room, room), null)
  assert.equal(campusRoute(room, place('H6')).path.length, 0)
  assert.match(campusRoute(room, place('H6')).steps[0].text, /ground floor/)
  assert.equal(campusComplex('B7'), 'B')
  assert.deepEqual(wingsInComplex('B'), ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7'])
})

test('same-floor routes connect both room doors along the corridor', () => {
  const route = campusRoute(place('B2.211'), place('B2.212'))
  assert.equal(route.steps.length, 1)
  const step = route.steps[0]
  assert.deepEqual(step.view, { building: 'B', level: 2 })
  assert.ok(step.path.length >= 4)
  for (let i = 1; i < step.path.length; i++) {
    const [x,z] = step.path[i]
    const [previousX,previousZ] = step.path[i-1]
    assert.ok(x === previousX || z === previousZ)
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { campusPlaces } from '../src/pages/campus/campusPlaces.js'
import { campusRoute,directionsRoute } from '../src/pages/campus/campusRoutes.js'
import { buildingCRooms,groundExits } from '../src/pages/campus/buildingC.js'
import { campusComplex, wingsInComplex } from '../src/pages/campus/campusFloors.js'

const place = (id) => campusPlaces.find((row) => row.id === id)

test('student directions keep B and D on the outdoor map',()=>{
  const a=place('B2.211'), b=place('D4.210')
  const route=directionsRoute(a,b)
  assert.ok(route.path.length>2)
  assert.ok(route.steps.every(step=>step.outdoor && step.path.length>1))
  assert.deepEqual(directionsRoute(b,a).path,[...route.path].reverse())
  assert.equal(directionsRoute(place('B2.211'),place('B2.212')).steps.length,0)
})

test('routes between an upper-floor C room and D use a ground-floor door in both directions',()=>{
  const from=buildingCRooms.find(room=>room.id==='C4.110')
  const to=place('D4.210')
  const route=directionsRoute(from,to)
  const exit=groundExits.find(exit=>exit.name===route.handoff)
  const firstOutdoor=route.steps.findIndex(step=>step.outdoor)
  assert.ok(firstOutdoor>0)
  assert.ok(route.steps.some(step=>step.kind==='stairs' && step.nextFloor===0))
  assert.deepEqual(route.steps[firstOutdoor-1].path.at(-1),exit.point)
  assert.deepEqual(route.steps[firstOutdoor].path[0],route.path[0])
  const inbound=directionsRoute(to,from)
  assert.equal(inbound.steps[0].outdoor,true)
  const firstIndoor=inbound.steps.findIndex(step=>!step.outdoor)
  assert.equal(inbound.steps[firstIndoor].level,0)
  assert.deepEqual(inbound.steps[firstIndoor].path[0],groundExits.find(exit=>exit.name===inbound.handoff).point)
  assert.equal(inbound.steps.at(-1).level,from.level)
})

test('outdoor routes follow connected paths and reverse when endpoints swap', () => {
  const from = place('B2.211'), to = place('library')
  const route = campusRoute(from, to)
  assert.ok(route.path.length > 10)
  assert.deepEqual(route.steps.map(({ view }) => view?.level), [2, 0, undefined, undefined, 0, -1])
  assert.ok(route.steps.filter(({ view }) => view).every(({ path }) => path.length > 1))
  assert.match(route.steps[4].text, /level −1/)
  assert.ok(route.steps[0].stair)
  for (let index = 1; index < route.steps.length; index++) {
    assert.deepEqual(route.steps[index-1].path.at(-1),route.steps[index].path[0])
  }
  assert.deepEqual(campusRoute(to, from).path, [...route.path].reverse())
  assert.ok(campusRoute(place('H3'), place('A2.101')).path.length > 2)
  assert.ok(campusRoute(place('clinic'), to).path.length > 2)
})

test('cross-wing steps stay on the whole building floor and share their endpoints', () => {
  const route = campusRoute(place('B2.211'),place('B4.201'))
  assert.ok(route.steps.length > 2)
  assert.deepEqual(route.path,[])
  assert.ok(route.steps.every(({ view }) => view.building === 'B' && view.level === 2))
  for (let index = 1; index < route.steps.length; index++) {
    assert.deepEqual(route.steps[index-1].path.at(-1),route.steps[index].path[0])
  }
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

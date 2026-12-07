import assert from 'node:assert/strict'
import test from 'node:test'
import { buildingCFloors,buildingCRooms,center,courtyard,distanceToSegment,floorPlans,floorWalls,groundExits,inside,interpolate,matchBuildingCRequest,opening,reserved } from '../src/pages/campus/buildingC.js'
import { buildingCRoute } from '../src/pages/campus/buildingCRoutes.js'

const room=(id)=>buildingCRooms.find(place=>place.id===id)
const space=(id)=>{
  const {level,spaceId}=room(id)
  return floorPlans.get(level).spaces.find(entry=>entry.id===spaceId)
}

test('the v4 geometry supplies room IDs, floor access and the aligned C3 stairs',()=>{
  assert.deepEqual(buildingCFloors,[0,1,2,3])
  assert.equal(new Set(buildingCRooms.map(place=>place.id)).size,buildingCRooms.length)
  for (const id of ['C1.110','C1.111','C6.110','C7.107','C7.108','C7.109','C7.110']) assert.ok(room(id),id)
  assert.deepEqual(matchBuildingCRequest('Take me to C 5 108').map(place=>place.id),['C5.108'])
  assert.deepEqual(matchBuildingCRequest('Take me to B2.211'),[])
  assert.equal(opening(space('C5.102')).point[1],1052)
  assert.equal(opening(space('C5.104')).point[1],1052)
  assert.deepEqual(floorPlans.get(1).spaces.find(entry=>entry.stairKey==='C3').polygon,
    floorPlans.get(3).spaces.find(entry=>entry.stairKey==='C3').polygon)
})

test('a same-floor walk uses the room thresholds and stays out of other rooms',()=>{
  const from=room('C5.102'),to=room('C5.104')
  const route=buildingCRoute(from,to)
  assert.equal(route.steps.length,1)
  const [step]=route.steps
  const start=space(from.id), finish=space(to.id)
  assert.deepEqual(step.path[0],center(start.polygon))
  assert.deepEqual(step.path[1],opening(start).point)
  assert.deepEqual(step.path.at(-2),opening(finish).point)
  assert.deepEqual(step.path.at(-1),center(finish.polygon))
  const other=floorPlans.get(1).spaces.filter(r=>r!==start && r!==finish)
  for (let i=1;i<step.path.length;i++) {
    for (let k=0;k<=20;k++) {
      const p=interpolate(step.path[i-1],step.path[i],k/20)
      assert.ok(!other.some(r=>inside(p,r.polygon)) && !inside(p,courtyard))
    }
  }
})

test('walks from each room threshold to the centerline before turning at the C3 and C4 corridor junction',()=>{
  const from=room('C3.110'),to=room('C4.110')
  const [step]=buildingCRoute(from,to).steps
  const entry=opening(space(from.id)).point, exit=opening(space(to.id)).point
  assert.deepEqual(step.path.slice(1,-1),[entry,[603,entry[1]],[603,173],[exit[0],173],exit])
})

test('crossing third-floor wings uses Floor 2 and leaves the reserved hub clear',()=>{
  const route=buildingCRoute(room('C2.301'),room('C5.301'))
  assert.deepEqual(route.steps.map(s=>[s.level,s.kind,s.nextFloor]),[
    [3,'walk',undefined],[3,'stairs',2],[2,'walk',undefined],[2,'stairs',3],[3,'walk',undefined],
  ])
  for (const step of route.steps.filter(s=>s.level===3)) {
    for (let i=1;i<step.path.length;i++) {
      for (let k=0;k<=20;k++) assert.ok(!inside(interpolate(step.path[i-1],step.path[i],k/20),reserved))
    }
  }
})

test('unmapped connections and room aliases get an explicit result',()=>{
  assert.deepEqual(buildingCRoute(room('C4.229'),room('C5.201')).steps,[])
  assert.match(buildingCRoute(room('C5.106'),room('C5.107')).message,/same mapped room/)
})

test('the ground floor keeps both C7.02 locations and leaves each marked exit open',()=>{
  assert.deepEqual(matchBuildingCRequest('Take me to the cafeteria').map(place=>place.name),['Cafeteria'])
  assert.equal(matchBuildingCRequest('Take me to C7.02').length,2)
  const walls=floorWalls(floorPlans.get(0)).filter(wall=>wall.kind==='perimeter')
  for (const exit of groundExits) {
    assert.ok(walls.every(({a,b})=>distanceToSegment(exit.point,a,b)>exit.width/2-.01),exit.name)
  }
})

test('the cafeteria-to-C5 route goes around the blocked ground-floor passage',()=>{
  const cafeteria=buildingCRooms.find(place=>place.name==='Cafeteria')
  const c5=buildingCRooms.find(place=>place.name==='C5.01')
  const route=buildingCRoute(cafeteria,c5)
  assert.deepEqual(route.steps.filter(step=>step.kind==='stairs').map(step=>step.nextFloor),[1,0])
  const [a,b]=floorPlans.get(0).walls[0].points
  for (const step of route.steps.filter(step=>step.level===0)) {
    for (let i=1;i<step.path.length;i++) for (let k=0;k<=20;k++) {
      assert.ok(distanceToSegment(interpolate(step.path[i-1],step.path[i],k/20),a,b)>1.5)
    }
  }
})

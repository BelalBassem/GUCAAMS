import { campusComplex, campusWing } from './campusFloors.js'
import { bounds, entrances, footprints, hubRing, map, pointInRing, STOREY } from './campusSite.js'
import { floorLabel } from './campusPlaces.js'

import { complexFloor, corridorLine, floorEntry, floorLayout } from './campusInterior.js'

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const offset = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t)
const blocked = map.buildings.map(([, , , rings]) => rings[0]).concat(hubRing ? [hubRing] : [])
  .map((ring) => ({ ring, bounds: bounds(ring) }))

function walkable(a, b) {
  const length = distance(a, b)
  for (let step = 0; step <= Math.ceil(length / 2); step++) {
    const [x,z] = offset(a, b, Math.min(1, step * 2 / Math.max(length, .01)))
    if (!pointInRing(x,z,map.boundary) || blocked.some(({ ring, bounds: [x0,z0,x1,z1] }) =>
      x >= x0 && x <= x1 && z >= z0 && z <= z1 && pointInRing(x,z,ring))) return false
  }
  return true
}

function makeGraph() {
  const nodes = [], keys = new Map()
  function node(point) {
    const key = point.join(',')
    if (!keys.has(key)) {
      keys.set(key, nodes.length)
      nodes.push({ point, edges: [] })
    }
    return keys.get(key)
  }
  function connect(a, b, weight) {
    if (a === b) return
    nodes[a].edges.push([b, weight])
    nodes[b].edges.push([a, weight])
  }
  for (const [street, path] of map.paths) {
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i]
      if (walkable(a, b)) connect(node(a), node(b), distance(a, b) * (street ? 1.35 : 1))
    }
  }
  const buckets = new Map()
  nodes.forEach(({ point }, index) => {
    const [col,row] = point.map((v) => Math.floor(v / 2))
    for (let x = col - 1; x <= col + 1; x++) for (let z = row - 1; z <= row + 1; z++) {
      for (const other of buckets.get(`${x},${z}`) ?? []) {
        const length = distance(point, nodes[other].point)
        if (length <= 2 && walkable(point, nodes[other].point)) connect(index, other, length)
      }
    }
    const key = `${col},${row}`
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(index)
  })
  return nodes
}

let graph
const accessCache = new Map()
function entranceLinks(building) {
  if (accessCache.has(building)) return accessCache.get(building)
  const wing = footprints.get(building)
  if (!wing) return []
  const [x0,z0,x1,z1] = bounds(wing.rings[0])
  const marked = entrances[building]
  const candidates = []
  if (marked) {
    for (let i = 0; i < marked.length; i += 2) {
      candidates.push([x0 + marked[i] * (x1-x0), z0 + marked[i+1] * (z1-z0)])
    }
  }
  const links = new Map()
  function link(point) {
    if (!floorEntry(building,point)) return
    graph.map(({ point: node }, index) => ({ index, node, length: distance(point, node) }))
      .filter(({ length }) => length <= 32)
      .sort((a, b) => a.length - b.length)
      .filter(({ node, length }) => walkable(offset(point, node, Math.min(1, 1 / Math.max(length, 1))), node))
      .slice(0, 3)
      .forEach(({ index, length }) => {
        if (!links.has(index) || length < links.get(index).length) links.set(index, { index, point, length })
      })
  }
  candidates.forEach(link)
  // Some marked entrances are outside concave wings' actual footprint.
  // In that case connect only where a mapped outdoor path can reach a facade.
  if (!links.size) {
    const outline = wing.rings[0]
    for (let i = 1; i < outline.length; i++) link(offset(outline[i - 1], outline[i], .5))
  }
  const result = [...links.values()]
  accessCache.set(building, result)
  return result
}

function routeOutside(from, to) {
  graph ??= makeGraph()
  const starts = entranceLinks(from), ends = entranceLinks(to)
  if (!starts.length || !ends.length) return null
  const costs = new Float64Array(graph.length).fill(Infinity)
  const previous = new Int32Array(graph.length).fill(-1)
  const done = new Uint8Array(graph.length)
  starts.forEach(({ index, length }) => { costs[index] = length })
  for (;;) {
    let best = -1, cost = Infinity
    for (let i = 0; i < costs.length; i++) if (!done[i] && costs[i] < cost) {
      best = i
      cost = costs[i]
    }
    if (best === -1) break
    done[best] = 1
    for (const [index, weight] of graph[best].edges) if (cost + weight < costs[index]) {
      costs[index] = cost + weight
      previous[index] = best
    }
  }
  const end = ends.reduce((best, row) => !best || costs[row.index] + row.length < costs[best.index] + best.length ? row : best, null)
  if (!Number.isFinite(costs[end.index])) return null
  const path = [end.point]
  let cursor = end.index
  while (previous[cursor] !== -1) {
    path.push(graph[cursor].point)
    cursor = previous[cursor]
  }
  path.push(graph[cursor].point, starts.find(({ index }) => index === cursor).point)
  return path.reverse()
}

function indoorStep(place, text, path) {
  return { text, section: place.building, view: { building: campusComplex(place.building), level: place.level }, path }
}

function stairStep(start, origin, connector, approach, toLevel, fromName) {
  const { first, last, flights, doorU } = connector
  const [near, far] = toLevel > start.level ? flights : [...flights].reverse()
  const path = indoorPath(approach, connector)
  const elevations = Array(path.length).fill(0)
  const rise = toLevel > start.level ? STOREY : -STOREY
  const points = [
    [doorU,near,0], [first,near,0], [last,near,rise/2],
    [last+connector.landing*.35,near,rise/2], [last+connector.landing*.35,far,rise/2],
    [last,far,rise/2], [first,far,rise], [doorU,far,rise], [doorU,connector.v,rise],
  ]
  for (const [u,v,y] of points) {
    path.push(origin.world(u,v))
    elevations.push(y)
  }
  return { ...indoorStep(start, `${fromName ? `From ${fromName}, follow` : 'Follow'} the corridor to the stairs. Go to ${floorLabel(toLevel).toLowerCase()}.`, path),
    elevations, stair: true, nextFloor: toLevel }
}

function indoorPath(a,b) {
  return [...(a.approach ? [...a.approach].reverse().slice(0,-1) : []),
    ...corridorLine(a,b), ...(b.approach?.slice(1) ?? [])]
}

function walkIndoors(section, fromLevel, from, toLevel, to, arrival, entrance) {
  const start = { building: section, level: fromLevel }
  const end = { building: section, level: toLevel }
  const origin = floorLayout(section, fromLevel)
  const destination = floorLayout(section, toLevel)
  const access = entrance ? floorEntry(section,entrance) : null
  const a = from ? origin?.rooms.find(({ room }) => room.id === from.id) : access ?? origin?.entry
  const b = to ? destination?.rooms.find(({ room }) => room.id === to.id) : access ?? destination?.entry
  if (!a || !b) return [indoorStep(end, `Follow campus signs to ${to?.name ?? 'the building exit'}.`, [])]
  if (fromLevel === toLevel) return [indoorStep(end, arrival, indoorPath(a,b))]
  const connector = origin.stair
  if (!connector || !destination.stair) return [indoorStep(end, `Follow campus signs to ${floorLabel(toLevel).toLowerCase()}.`, [])]
  return [
    stairStep(start, origin, connector, a, toLevel, from?.name),
    indoorStep(end, arrival, indoorPath(destination.stair,b)),
  ]
}

function connectedFloorRoute(from, to) {
  if (from.entrance || to.entrance || from.level !== to.level || campusComplex(from.building) !== campusComplex(to.building)) return null
  const { sections, links } = complexFloor(campusComplex(from.building),from.level)
  const start = sections.find(({ section }) => section === from.building)?.layout.rooms.find(({ room }) => room.id === from.id)
  const target = sections.find(({ section }) => section === to.building)?.layout.rooms.find(({ room }) => room.id === to.id)
  if (!start || !target) return null
  const explored = new Set([from.building])
  const queue = [{ section: from.building, at: start, steps: [] }]
  for (const state of queue) {
    if (state.section === to.building) return [...state.steps,indoorStep(to,`Follow the corridor to ${to.name}.`,corridorLine(state.at,target))]
    for (const link of links) {
      const side = link.sections.indexOf(state.section)
      if (side < 0) continue
      const next = link.sections[1-side]
      if (explored.has(next)) continue
      explored.add(next)
      const points = side === 0 ? link.path : [...link.path].reverse()
      const stepPath = [...corridorLine(state.at,side === 0 ? link.from : link.to),...points.slice(1)]
      queue.push({ section: next, at: side === 0 ? link.to : link.from,
        steps: [...state.steps,{ ...indoorStep({ building: next, level: to.level },`Continue toward ${next}.`,stepPath), throughWing: next }] })
    }
  }
  return null
}

function outdoorSteps(path, text) {
  const stages = []
  let length = 0, start = 0
  for (let i=1;i<path.length-1;i++) {
    length += distance(path[i-1],path[i])
    if (length < 125 || distance(path[i],path.at(-1)) < 26) continue
    stages.push(path.slice(start,i+1))
    start = i
    length = 0
  }
  stages.push(path.slice(start))
  return stages.map((path,index) => ({
    text: index === stages.length-1 ? text : 'Continue along the highlighted outdoor path.',
    view: null,path,outdoor: true,
  }))
}

export function campusRoute(from, to) {
  if (!from || !to || from.id === to.id) return null
  const a = campusWing(from.building), b = campusWing(to.building)
  const arrival = to.entrance ? `Follow campus signs to the ${to.name}.` : `Follow the highlighted corridor to ${to.name}.`
  const note = 'Indoor routes and entrances are schematic. Follow posted room and exit signs on campus.'
  const origin = from.entrance ? null : from
  const destination = to.entrance ? null : to
  const section = (room) => room.building === 'A' ? 'A2' : room.building
  if (section(from) === section(to)) {
    return { path: [], steps: walkIndoors(section(from), from.level, origin, to.level, destination, arrival), note }
  }
  const acrossFloor = connectedFloorRoute(from,to)
  if (acrossFloor) {
    return { path: [], steps: acrossFloor, note }
  }
  if (a === b) {
    return {
      path: [],
      steps: [
        ...(origin ? walkIndoors(from.building, from.level, origin, 0, null, `Follow the corridor to the ${from.building} ground-floor entrance.`) : []),
        { text: `Follow Building A signage from ${from.building} to ${to.building}. The link between these sections is unverified.`, view: { building: 'A', level: null }, path: [] },
        ...(destination ? walkIndoors(to.building, 0, null, to.level, destination, arrival) : []),
      ],
      note,
    }
  }
  const path = routeOutside(a, b)
  if (!path) return { path: [], steps: [], note: 'A connected outdoor route is unavailable for these locations.' }
  return {
    path,
    steps: [
      ...(origin ? walkIndoors(from.building, from.level, origin, 0, null, 'Follow the highlighted corridor toward the building exit.',path[0]) : []),
      ...outdoorSteps(path,destination ? 'Follow the highlighted outdoor paths to the destination building.' : `Follow the highlighted outdoor paths to the ${to.name}.`),
      ...(destination ? walkIndoors(to.building, 0, null, to.level, destination, arrival,path.at(-1)) : []),
    ],
    note,
  }
}

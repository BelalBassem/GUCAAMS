import { campusWing, floorsFor, placesOnFloor, wingsInComplex } from './campusFloors.js'
import { bounds, footprints, pointInRing } from './campusSite.js'

function insideRings(x, z, rings) {
  return pointInRing(x, z, rings[0]) && !rings.slice(1).some((ring) => pointInRing(x, z, ring))
}

// Find a usable rectangle within each wing (and within its half for A2/A6).
function roomEnvelope(rings, section) {
  const [x0, z0, x1, z1] = bounds(rings[0])
  const mid = (z0 + z1) / 2
  const north = section === 'A6' ? mid : z0
  const south = section === 'A2' ? mid : z1
  const size = 22
  const dx = (x1 - x0) / size, dz = (south - north) / size
  const grid = Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, c) =>
    [0.02, .5, .98].every((px) => [0.02, .5, .98].every((pz) => insideRings(x0 + (c + px) * dx, north + (r + pz) * dz, rings)))))
  let best = [0, 0, 0, 0], score = 0
  for (let r = 0; r < size; r++) {
    const possible = Array(size).fill(true)
    for (let end = r; end < size; end++) {
      let start = 0
      for (let c = 0; c < size; c++) {
        possible[c] &&= grid[end][c]
        if (!possible[c]) start = c + 1
        const current = (end - r + 1) * (c - start + 1)
        if (current > score) {
          best = [start, r, c + 1, end + 1]
          score = current
        }
      }
    }
  }
  return [x0 + best[0] * dx, north + best[1] * dz, x0 + best[2] * dx, north + best[3] * dz]
}

// The floor sketches establish corridor orientation. Doors and shaft placement are schematic.
const stairEnd = { B2: 0, B3: 1, B4: 1, B5: 1, C1: 0, C2: 1, C3: 1, C4: 1, C5: 0, C6: 0, C7: 1,
  D1: 0, D3: 0, D4: 1, D5: 1, D7: 1 }
const elevatorWings = new Set(['C3', 'C6'])
const envelopes = new Map()

export function floorLayout(section, level) {
  if (section === 'A') section = 'A2'
  const wing = campusWing(section)
  const footprint = footprints.get(wing)
  if (!footprint) return null
  if (!envelopes.has(section)) envelopes.set(section, roomEnvelope(footprint.rings, section))
  const [x0, z0, x1, z1] = envelopes.get(section)
  const w = x1 - x0, d = z1 - z0
  const vertical = section === 'C5' || (!['C2', 'C4'].includes(section) && d > w)
  const length = vertical ? d : w
  const depth = vertical ? w : d
  if (length < 1 || depth < 1) return null
  const world = (u,v) => vertical ? [x0+v,z0+u] : [x0+u,z0+v]
  const passage = Math.min(depth * .32, 3.5)
  const bank = (depth - passage) / 2
  const mid = depth / 2
  const shaftLength = Math.min(length * .38, Math.max(5.2, Math.min(bank * 1.28, 8.2)))
  const atEnd = (stairEnd[section] ?? 0) === 1
  const shaftStart = atEnd ? length - shaftLength : 0
  const hasStair = floorsFor(wing).length > 1
  const start = hasStair && !atEnd ? shaftLength : 0
  const roomLength = length - (hasStair ? shaftLength : 0)
  const members = placesOnFloor(wing, level).filter(({ building }) => building === section || (section === 'A2' && building === 'A'))
  const bay = roomLength / Math.max(1, Math.ceil(members.length / 2))
  const rooms = members.map((room, index) => {
    const u = start + (Math.floor(index / 2) + .5) * bay
    const far = index % 2 === 1
    const v = far ? depth - bank / 2 : bank / 2
    return {
      room, u, v, point: world(u, v), bay, bank, far,
      hall: world(u, mid), door: world(u, far ? depth - bank : bank),
    }
  })
  const stair = hasStair ? stairwell() : null
  function stairwell() {
    const u = shaftStart + shaftLength / 2
    const front = shaftStart, back = shaftStart + shaftLength
    const landing = shaftLength * .22
    const first = front + landing
    const last = back - landing
    const handrail = bank / 2
    const doorU = front + landing / 2
    return {
      kind: 'stairs', u, v: handrail, front, back, first, last, landing, doorU,
      hall: world(doorU, mid), door: world(doorU, bank), point: world(doorU, handrail),
      flights: [bank * .75, bank * .25],
    }
  }
  const lift = hasStair && elevatorWings.has(section) ? {
    kind: 'lift', u: shaftStart + shaftLength / 2, v: depth - bank / 2,
    hall: world(shaftStart + shaftLength / 2, mid), door: world(shaftStart + shaftLength / 2, depth - bank),
  } : null
  return {
    rooms, vertical, world, length, depth, passage, bank, mid, shaftLength, stair, lift,
    local: ([x,z]) => vertical ? [z-z0,x-x0] : [x-x0,z-z0],
    ends: [world(.35,mid),world(length-.35,mid)].map((point) => ({ point, door: point, hall: point })),
    entry: { door: world(atEnd ? .12 : length - .12, mid), hall: world(atEnd ? .12 : length - .12, mid) },
  }
}

function sectionsOnFloor(building, level) {
  const sections = building === 'A' ? ['A2', 'A6'] : wingsInComplex(building)
  return sections.map((section) => ({ section, layout: floorLayout(section, level) })).filter(({ layout }) => layout)
}

function blockedByRoom(point, layout) {
  const [u,v] = layout.local(point)
  if (u < 0 || u > layout.length || Math.abs(v-layout.mid) < layout.passage/2) return false
  if (layout.stair && v >= 0 && v < layout.bank && u > layout.stair.front && u < layout.stair.back) return true
  return layout.rooms.some((room) => Math.abs(u-room.u) < room.bay/2 && Math.abs(v-room.v) < room.bank/2)
}

// Infer passages only within the adjoining floor footprints and outside room banks.
function circulation(outlines, origins, destinations, allowed) {
  const grid = .65
  const [x0,z0,x1,z1] = bounds(outlines.flatMap((rings) => rings[0]))
  const width = Math.ceil((x1-x0)/grid)+1
  const depth = Math.ceil((z1-z0)/grid)+1
  const at = ([x,z]) => Math.round((x-x0)/grid)+width*Math.round((z-z0)/grid)
  const world = (id) => [x0+(id%width)*grid,z0+Math.floor(id/width)*grid]
  const previous = new Int32Array(width*depth).fill(-2)
  const queue = []
  const starts = new Map(), targets = new Map()
  for (const end of origins) {
    const id = at(end.point)
    previous[id] = -1
    queue.push(id)
    starts.set(id,end)
  }
  for (const end of destinations) targets.set(at(end.point),end)
  for (let i=0;i<queue.length;i++) {
    const current = queue[i]
    if (targets.has(current)) {
      const points = []
      let cursor = current
      while (previous[cursor] !== -1) {
        points.push(world(cursor))
        cursor = previous[cursor]
      }
      const from = starts.get(cursor), to = targets.get(current)
      const path = [from.point,world(cursor),...points.reverse(),to.point]
      return { from, to, path: path.filter((point,index) => {
        if (!index || index === path.length-1) return true
        const [px,pz] = path[index-1], [nx,nz] = path[index+1]
        return (px !== point[0] || nx !== point[0]) && (pz !== point[1] || nz !== point[1])
      }) }
    }
    for (const next of [
      current%width > 0 ? current-1 : -1,
      current%width < width-1 ? current+1 : -1,
      current-width, current+width,
    ]) {
      if (previous[next] !== -2 || (!targets.has(next) && !allowed(world(next)))) continue
      previous[next] = current
      queue.push(next)
    }
  }
  return null
}

const floorCache = new Map()
export function complexFloor(building, level) {
  const key = `${building}:${level}`
  if (floorCache.has(key)) return floorCache.get(key)
  const sections = sectionsOnFloor(building,level)
  const links = []
  sections.forEach(({ section, layout },index) => {
    const rings = footprints.get(campusWing(section)).rings
    const [x0,z0,x1,z1] = bounds(rings[0])
    for (const other of sections.slice(index+1)) {
      const candidate = footprints.get(campusWing(other.section)).rings
      const [a,b,c,d] = bounds(candidate[0])
      if (x0 > c || x1 < a || z0 > d || z1 < b || candidate === rings) continue
      const link = circulation([rings,candidate],layout.ends,other.layout.ends,(point) =>
        (insideRings(...point,rings) || insideRings(...point,candidate)) &&
        !blockedByRoom(point,layout) && !blockedByRoom(point,other.layout))
      if (link) links.push({ ...link, sections: [section,other.section] })
    }
  })
  const result = { sections, links }
  floorCache.set(key,result)
  return result
}

export function floorEntry(section, point) {
  const rooms = floorLayout(section,0)
  const rings = footprints.get(campusWing(section))?.rings
  if (!rooms || !rings) return null
  const portal = { point, door: point, hall: point }
  const access = circulation([rings],rooms.ends,[portal],(candidate) =>
    insideRings(...candidate,rings) && !blockedByRoom(candidate,rooms))
  return access ? { ...access.from, approach: access.path } : null
}

export function corridorLine(from, to) {
  return [from.point ?? from.door, from.door, from.hall, to.hall, to.door, to.point ?? to.door]
    .filter((point, index, points) => !index || point.some((coordinate, axis) => coordinate !== points[index - 1][axis]))
}

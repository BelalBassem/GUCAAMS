import { campusWing, floorsFor, placesOnFloor } from './campusFloors.js'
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
  const size = 15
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
  const shaftLength = Math.min(length * .27, 5.2)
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
  const stair = hasStair ? {
    kind: 'stairs', u: shaftStart + shaftLength / 2, v: bank / 2,
    hall: world(shaftStart + shaftLength / 2, mid), door: world(shaftStart + shaftLength / 2, bank),
  } : null
  const lift = hasStair && elevatorWings.has(section) ? {
    kind: 'lift', u: shaftStart + shaftLength / 2, v: depth - bank / 2,
    hall: world(shaftStart + shaftLength / 2, mid), door: world(shaftStart + shaftLength / 2, depth - bank),
  } : null
  return {
    rooms, vertical, world, length, depth, passage, bank, mid, shaftLength, stair, lift,
    entry: { door: world(atEnd ? .12 : length - .12, mid), hall: world(atEnd ? .12 : length - .12, mid) },
  }
}

export function corridorLine(from, to) {
  return [from.point ?? from.door, from.door, from.hall, to.hall, to.door, to.point ?? to.door]
    .filter((point, index, points) => !index || point.some((coordinate, axis) => coordinate !== points[index - 1][axis]))
}

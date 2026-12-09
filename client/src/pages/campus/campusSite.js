import map from './campusGeometry.json' with { type: 'json' }

export { map }
export const STOREY = 3.9
export const footprints = new Map(map.buildings.filter(([, name]) => name).map(([, name, height, rings]) => [
  name === 'Admissions Office' ? 'admission' : name, { height, rings },
]))

export const entrances = {
  B1: [0,.45,1,.6], B2: [.6,0,.7,1], B3: [0,.5,1,.5], B4: [.54,0,.62,1],
  B5: [0,.5,1,.5], B7: [1,.57], C1: [0,.3,1,.5], C2: [.65,0,1,.5,.62,1],
  C3: [0,.56,1,.45], C4: [.54,1], C5: [1,.42], C6: [.64,0], C7: [1,.72],
  D1: [1,.48], D2: [.6,0,.6,1], D3: [0,.5], D4: [.65,1], D5: [.55,1], D6: [1,.72], D7: [.66,0],
}

export function bounds(points) {
  const x = points.map((point) => point[0])
  const z = points.map((point) => point[1])
  return [Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z)]
}

export function center(points) {
  const [x0, z0, x1, z1] = bounds(points)
  return [(x0 + x1) / 2, (z0 + z1) / 2]
}

export const mainPitch = map.land.find(([kind,ring]) => kind === 'pitch' && center(ring)[0] > 50)?.[1]

export function pointInRing(x, z, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[j]
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside
  }
  return inside
}

// The central Social Hub is a storey below the adjoining campus paths.
export const hubRing = map.land.find(([kind, ring]) =>
  kind === 'green' && Math.hypot(...center(ring).map((value, axis) => value - [-120, 133][axis])) < 12)?.[1]

import { bounds, center, hubRing, map, pointInRing } from './campusSite.js'

// Colors sampled from the north-up reference. The geometry does not use an image texture.
export const exteriorColors = {
  sand: '#cfb387', paleSand: '#dcca9d', pavement: '#bbb6a4', road: '#747a6e',
  curb: '#c4c0ac', walk: '#c9c2ab', parking: '#676a60', green: '#566b44',
  field: '#315237', track: '#777569', court: '#6091a0', clay: '#b47c5e',
  roof: '#d7c7a9', darkRoof: '#afaa8f', wall: '#c1ab8a', glass: '#5c6257',
}

export function roofColor(name,height) {
  if (name?.includes('K Building')) return '#b5bda9'
  return height > 7 ? exteriorColors.roof : exteriorColors.darkRoof
}

const mainPitch = map.land.find(([kind,ring]) => kind === 'pitch' && center(ring)[0] > 50)?.[1]
const [nw,ne,,sw] = mainPitch
const origin = center(mainPitch)
const shortAxis = [(ne[0]-nw[0])/67,(ne[1]-nw[1])/67]
const longAxis = [(sw[0]-nw[0])/104,(sw[1]-nw[1])/104]
const pitchPoint = (across,along) => [
  origin[0]+shortAxis[0]*across+longAxis[0]*along,
  origin[1]+shortAxis[1]*across+longAxis[1]*along,
]

export function trackRing(radius, straight = 37) {
  const ring = []
  for (const sign of [-1,1]) for (let i=0;i<=28;i++) {
    const angle = (i/28+(sign === -1 ? 1 : 0))*Math.PI
    ring.push(pitchPoint(Math.cos(angle)*radius,sign*straight+Math.sin(angle)*radius))
  }
  return [...ring,ring[0]]
}

export const fieldMarkings = [
  [[-24,-43],[24,-43],[24,43],[-24,43],[-24,-43]],
  [[-24,0],[24,0]],
  [[-11,-43],[-11,-31],[11,-31],[11,-43]],
  [[-11,43],[-11,31],[11,31],[11,43]],
  Array.from({ length: 33 }, (_,i) => [Math.cos(i*Math.PI/16)*6,Math.sin(i*Math.PI/16)*6]),
].map((points) => points.map(([x,z]) => pitchPoint(x,z)))

function courtColor(ring) {
  const [x,z] = center(ring)
  if (x < -100) return exteriorColors.field
  if ((z < -40 && x < -55) || x > -32) return exteriorColors.clay
  return exteriorColors.court
}

export const landSurfaces = map.land.flatMap(([kind,ring]) => {
  if (ring === mainPitch) return []
  if (ring === hubRing) return [{ kind:'hub',ring,color:'#3e593e' }]
  if (kind === 'pitch') return [{ kind:'court', ring,color:courtColor(ring) }]
  // The northwest depot and south k-building work areas have pale mineral ground.
  const [x,z] = center(ring)
  const color = kind === 'parking' ? (z < -180 || (x < 190 && z > 200) ? '#a99c81' : exteriorColors.parking) : exteriorColors.green
  return [{ kind,ring,color }]
})

const paths = map.paths.flatMap(([,points]) => points.slice(1).map((point,i) => [points[i],point]))
const buildingRings = map.buildings.map(([, , , rings]) => rings[0])
const blocked = [...buildingRings,trackRing(38)].map((ring) => ({ ring, bounds: bounds(ring) }))
const treeTones = ['#354e39','#4c633f','#596947','#3b563b','#5b6f49']
const random = (a,b) => {
  const hash = Math.sin(a*273.5+b*153.3)*43758.5453
  return hash-Math.floor(hash)
}

export const plantings = landSurfaces.flatMap(({ kind,ring }) => {
  if (kind !== 'green') return []
  const [x0,z0,x1,z1] = bounds(ring)
  const trees = []
  for (let x=Math.ceil(x0/6)*6;x<x1;x+=6) for (let z=Math.ceil(z0/6)*6;z<z1;z+=6) {
    const seed = random(x,z)
    if (seed < .43) continue
    const px = x+(seed-.5)*3
    const pz = z+(random(z,x)-.5)*3
    if (!pointInRing(px,pz,ring) || blocked.some(({ ring,bounds:[a,b,c,d] }) =>
      px >= a && px <= c && pz >= b && pz <= d && pointInRing(px,pz,ring))) continue
    const nearPath = paths.some(([[ax,az],[bx,bz]]) => {
      if (px < Math.min(ax,bx)-3 || px > Math.max(ax,bx)+3 || pz < Math.min(az,bz)-3 || pz > Math.max(az,bz)+3) return false
      const dx = bx-ax,dz = bz-az
      const t = Math.max(0,Math.min(1,((px-ax)*dx+(pz-az)*dz)/(dx*dx+dz*dz || 1)))
      return Math.hypot(px-ax-t*dx,pz-az-t*dz) < 3
    })
    if (nearPath) continue
    trees.push({ x:px, z:pz, size:1.05+seed*1.5, color:treeTones[Math.min(4,Math.floor(random(px,pz)*5))] })
  }
  return trees
})

export const pavedAreas = [
  [[-363,-167],[-162,-183],[-115,-175],[-102,-118],[-196,-87],[-359,-68],[-363,-167]],
  [[-355,24],[-213,20],[27,25],[53,162],[14,176],[-130,150],[-206,168],[-359,164],[-355,24]],
  [[-357,167],[-198,166],[-142,189],[-110,167],[-96,216],[-74,330],[-362,333],[-357,167]],
  [[184,-30],[345,-105],[371,-90],[376,34],[175,37],[184,-30]],
  [[138,44],[367,41],[375,196],[183,200],[138,44]],
]

export const solarArrays = [
  ...Array.from({ length: 9 }, (_,index) => ({ x:-199,z:-260+index*7.6,width:54,depth:4.3,height:.45 })),
  ...Array.from({ length: 3 }, (_,row) => Array.from({ length: 9 }, (_,index) => ({
    x:-296+index*5.4,z:-251+row*10,width:2.8,depth:6,height:.75,
  }))).flat(),
]

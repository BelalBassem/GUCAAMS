import geometry from './buildingCGeometry.json' with { type: 'json' }
import { campusPlaces, floorLabel } from './campusPlaces.js'
import { groundPlan } from './buildingCGround.js'

export { groundExits } from './buildingCGround.js'

export const { outline, courtyard, reserved, unitsPerMetre } = geometry
const floors=[groundPlan(outline),...geometry.floors.map(floor=>floor.level!==1 ? floor : {
  ...floor,spaces:floor.spaces.map(space=>space.id==='C4-45' ? {...space,stairKey:'C4'} : space),
})]
export const buildingCFloors = floors.map(({ level }) => level)
export const floorPlans = new Map(floors.map((floor) => [floor.level, floor]))
export const floorBounds = bounds(outline)

export const mapPalette = {
  backdrop: '#e8eeef', slab: '#d3d8d3', walk: '#f5f4ee', wall: '#627371',
  room: '#e1e9e5', cafeteria: '#ede3cd', bathroom: '#d6e5e8', elevator: '#bdcdd0', stairs: '#d9ddd4',
  unmapped: '#eaece6', mpc: '#dbe4dd', reserved: '#d9c6bf', closed: '#9d7467',
  from: '#1d665d', to: '#b94726', route: '#d45526', preview: '#977154', visited: '#a78974',
}

export const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1])
export const interpolate = (a,b,t) => [a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]

export function bounds(points) {
  return points.reduce(([x0,z0,x1,z1],[x,z]) => [Math.min(x0,x),Math.min(z0,z),Math.max(x1,x),Math.max(z1,z)],
    [Infinity,Infinity,-Infinity,-Infinity])
}

export function inside(point,polygon) {
  let contained = false
  const [x,z] = point
  for (let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const [a,b] = polygon[i], [c,d] = polygon[j]
    if ((b>z)!==(d>z) && x<(c-a)*(z-b)/(d-b)+a) contained = !contained
  }
  return contained
}

export function center(polygon) {
  return polygon.reduce(([x,z],p) => [x+p[0]/polygon.length,z+p[1]/polygon.length],[0,0])
}

export function distanceToSegment(point,a,b) {
  const dx=b[0]-a[0], dz=b[1]-a[1]
  const t=Math.max(0,Math.min(1,((point[0]-a[0])*dx+(point[1]-a[1])*dz)/(dx*dx+dz*dz||1)))
  return distance(point,interpolate(a,b,t))
}

export function opening(space) {
  if (!space.entrance) return null
  const { edge,at,open }=space.entrance
  const a=space.polygon[edge], b=space.polygon[(edge+1)%space.polygon.length]
  const length=distance(a,b)
  const point=interpolate(a,b,at)
  const midpoint=center(space.polygon)
  const normal=[(a[1]-b[1])/length,(b[0]-a[0])/length]
  const inward=(midpoint[0]-point[0])*normal[0]+(midpoint[1]-point[1])*normal[1] >= 0 ? normal : normal.map(v=>-v)
  const width=open ? length : space.type==='stairs' ? length-2*Math.min(7,length*.15) : Math.min(12,Math.max(4,length*.31))
  return { point,inward,width,a:interpolate(a,b,at-width/(2*length)),b:interpolate(a,b,at+width/(2*length)) }
}

export function perimeterOpening(exit) {
  const a=outline[exit.edge], b=outline[(exit.edge+1)%outline.length]
  const length=distance(a,b), dx=(b[0]-a[0])/length, dz=(b[1]-a[1])/length
  const [x,z]=exit.point, half=exit.width/2
  return {a:[x-dx*half,z-dz*half],b:[x+dx*half,z+dz*half],inward:[-dz,dx]}
}

export const floorVoid=(level)=>level===3 ? reserved : level>0 ? courtyard : null

export function floorWalls(plan) {
  const unique=new Map()
  const add=(a,b,width=1.5,kind='wall') => {
    if (distance(a,b)<.04) return
    const key=[a.join(','),b.join(',')].sort().join('|')
    if (!unique.has(key) || unique.get(key).width<width) unique.set(key,{a,b,width,kind})
  }
  const border=floorVoid(plan.level)
  outline.forEach((a,i)=>{
    const b=outline[(i+1)%outline.length]
    const exit=plan.exits?.find(exit=>exit.edge===i)
    if (exit) {
      const gap=perimeterOpening(exit)
      add(a,gap.a,3,'perimeter')
      add(gap.b,b,3,'perimeter')
    } else add(a,b,3,'perimeter')
  })
  border?.forEach((a,i)=>add(a,border[(i+1)%border.length],2,plan.level===3 ? 'restricted' : 'rail'))
  plan.walls.forEach(({points,width,kind})=>points.slice(1).forEach((b,i)=>add(points[i],b,width,kind)))
  for (const space of plan.spaces) {
    if (space.walkThrough) continue
    const door=opening(space)
    space.polygon.forEach((a,i)=>{
      const b=space.polygon[(i+1)%space.polygon.length]
      if (i===space.entrance?.edge) {
        add(a,door.a)
        add(door.b,b)
      } else add(a,b)
    })
  }
  return [...unique.values()]
}

const catalog = new Map(campusPlaces.map(place=>[place.id,place]))
const order=new Intl.Collator('en',{numeric:true})
const upperRooms = geometry.floors.flatMap(({level,spaces})=>spaces.flatMap(space=>
  space.labels.filter(label=>/^C[1-7]\.[123]\d\d$/.test(label) && Number(label.split('.')[1][0])===level).map((id)=>({
    id,name:id,level,wing:space.wing,building:space.wing,area:'C',spaceId:space.id,type:catalog.get(id)?.type,
    detail:`Wing ${space.wing} · Floor ${level}`,
  })),
)).filter((room,_,rooms)=>rooms.filter(other=>other.id===room.id).length===1)
const groundRooms=floorPlans.get(0).spaces.filter(space=>space.labels.length).map(space=>({
  id:space.id,name:space.labels[0],level:0,wing:space.wing,building:space.wing,area:'C',spaceId:space.id,
  detail:[`Wing ${space.wing}`,floorLabel(0),space.detail].filter(Boolean).join(' · '),
}))
export const buildingCRooms=[...groundRooms,...upperRooms].sort((a,b)=>order.compare(a.name,b.name))

export const buildingCFloorLandings = floors.flatMap(({ level, spaces }) => {
  const landings = new Map()
  for (const { type, wing, entrance, id } of spaces) {
    if (type !== 'stairs' || !entrance || landings.has(wing)) continue
    landings.set(wing, {
      id: `landing:${wing}:${level}`, name: `${wing} · ${floorLabel(level)}`, building: wing, wing,
      level, area: 'C', spaceId: id, floorLanding: true, detail: 'Stair landing',
    })
  }
  return [...landings.values()]
})

export function findBuildingCRooms(query, floor) {
  const code=query.toLowerCase().replace(/[^a-z0-9]/g,'')
  return buildingCRooms.filter(room=>(!floor || floor===room.level) &&
    (!code || room.name.toLowerCase().replace(/[^a-z0-9]/g,'').includes(code)))
}

export function matchBuildingCRequest(command) {
  if (/\b(?:not|don't|do not|never)\b/i.test(command)) return []
  const codes=new Set([...command.matchAll(/\bc\s*([1-7])\s*[.\-\s]?\s*([1-3])\s*(\d)\s*(\d)\b/gi)]
    .map(([,wing,floor,a,b])=>`C${wing}.${floor}${a}${b}`))
  const normal=command.toLowerCase().replace(/[^a-z0-9]/g,'')
  return buildingCRooms.filter(room=>codes.has(room.id) ||
    (room.level===0 && normal.endsWith(room.name.toLowerCase().replace(/[^a-z0-9]/g,''))))
}

export const wingPositions = [
  ['C1',[590,553]],['C2',[995,549]],['C3',[631,230]],['C4',[1002,172]],
  ['C5',[570,826]],['C6',[338,616]],['C7',[183,790]],
]

export function visibleRouteParts(route,activeStep,level) {
  const entries=route?.steps ?? []
  const current=entries[activeStep]
  return {
    current:current?.level===level ? current : null,
    previous:entries.slice(0,Math.max(0,activeStep)).filter(step=>step.level===level),
    preview:activeStep<0 ? entries.filter(step=>step.level===level) : [],
  }
}

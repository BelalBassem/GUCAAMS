import { bounds, center, distance, distanceToSegment, floorBounds, floorPlans, floorVoid, floorWalls, inside, interpolate, opening,
  outline, perimeterOpening, unitsPerMetre } from './buildingC.js'

const stride=4
const [x0,z0,x1,z1]=floorBounds
const columns=Math.ceil((x1-x0)/stride)+1, rows=Math.ceil((z1-z0)/stride)+1
const cellCount=columns*rows
const directions=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]
const stairs=new Map()
const floorGraphs=new Map()
const toPoint=(index)=>[x0+(index%columns)*stride,z0+Math.floor(index/columns)*stride]

// Centerlines in the open C1 circulation area on Floors 1 and 2. The
// four junctions meet the C2, C3, C5 and C6 corridor strokes in the plan.
const c5Junction=interpolate([566,678],[569,775],(695-678)/(775-678))
const hubCorridors=[
  {width:26,points:[[603,455],[688,455],[741,508],[744,548],[744,565],[613,695],c5Junction]},
  {width:26,points:[[603,455],[478,590],[477,616],[477,649],[527,695],c5Junction]},
]

function cachedPolygon(polygon) {
  const [left,top,right,bottom]=bounds(polygon)
  return (point)=>point[0]>=left && point[0]<=right && point[1]>=top && point[1]<=bottom && inside(point,polygon)
}

function cachedStrokes(strokes) {
  return strokes.flatMap(({points,width})=>points.slice(1).map((b,i)=>{
    const a=points[i], radius=width/2
    const [x,z,X,Z]=bounds([a,b])
    return (p)=>p[0]>=x-radius && p[0]<=X+radius && p[1]>=z-radius && p[1]<=Z+radius &&
      distanceToSegment(p,a,b)<radius
  }))
}

function isWalkable(plan) {
  const boundary=cachedPolygon(outline)
  const areas=plan.openAreas.map(cachedPolygon)
  const paths=cachedStrokes(plan.corridors)
  const obstructions=plan.spaces.filter(space=>!space.walkThrough).map(({polygon})=>cachedPolygon(polygon))
  const hole=floorVoid(plan.level)
  const closed=hole ? cachedPolygon(hole) : ()=>false
  const walls=cachedStrokes(plan.walls)
  return (point)=>boundary(point) && !closed(point) &&
    (areas.some(test=>test(point)) || paths.some(test=>test(point))) &&
    !obstructions.some(test=>test(point)) && !walls.some(test=>test(point))
}

function clearSegment(a,b,walkable) {
  const count=Math.max(1,Math.ceil(distance(a,b)/1.2))
  for (let i=0;i<=count;i++) {
    if (!walkable(interpolate(a,b,i/count))) return false
  }
  return true
}

function project(point,a,b) {
  const dx=b[0]-a[0], dz=b[1]-a[1]
  const t=((point[0]-a[0])*dx+(point[1]-a[1])*dz)/(dx*dx+dz*dz)
  return t>=0 && t<=1 ? interpolate(a,b,t) : null
}

function corridorNetwork(plan,walkable) {
  const hallways=plan.level===1 || plan.level===2 ? [...plan.corridors,...hubCorridors] : plan.corridors
  const axes=hallways.flatMap(({points,width})=>points.slice(1).map((b,i)=>({a:points[i],b,radius:width/2})))
  const joints=[...new Map(axes.flatMap(({a,b})=>[a,b]).map(point=>[point.join(','),point])).values()]
    .filter(point=>axes.filter(({a,b})=>distanceToSegment(point,a,b)<.01).length>1 && walkable(point))
  const onAxis=(p,{a,b})=>distanceToSegment(p,a,b)<.01
  const sameAxis=(a,b)=>axes.some(axis=>onAxis(a,axis) && onAxis(b,axis))
  const walls=floorWalls(plan).map(({a,b,width})=>({a,b,radius:width/2,box:bounds([a,b])}))
  function snap(point) {
    for (const joint of joints) {
      if (distance(point,joint)<stride && clearSegment(point,joint,walkable)) return joint
    }
    let best=point, closest=Infinity
    for (const {a,b,radius} of axes) {
      const candidate=project(point,a,b)
      if (!candidate) continue
      const offset=distance(point,candidate)
      if (offset<closest && offset<radius && clearSegment(point,candidate,walkable)) {
        best=candidate
        closest=offset
      }
    }
    return best
  }
  function weight(point) {
    const [x,z]=point
    let clearance=16
    for (const {a,b,radius,box:[left,top,right,bottom]} of walls) {
      const reach=clearance+radius
      if (x<left-reach || x>right+reach || z<top-reach || z>bottom+reach) continue
      clearance=Math.min(clearance,distanceToSegment(point,a,b)-radius)
    }
    const offset=Math.min(...axes.map(({a,b})=>distanceToSegment(point,a,b)))
    return 1+Math.max(0,1-clearance/16)**2+Math.min(.95,offset*.045)
  }
  function cost(a,b) {
    const length=distance(a,b)
    const count=Math.max(1,Math.ceil(length/4))
    let total=0
    for (let i=0;i<count;i++) total+=weight(interpolate(a,b,(i+.5)/count))
    return length*total/count
  }
  function doorApproach(door) {
    const start=door.point.map((value,axis)=>value-door.inward[axis]*1.5)
    if (!walkable(start)) return null
    const end=start.map((value,axis)=>value-door.inward[axis]*46)
    const ray=[end[0]-start[0],end[1]-start[1]]
    let best=null, nearest=Infinity
    for (const {a,b} of axes) {
      const cross=(p,q)=>p[0]*q[1]-p[1]*q[0]
      const axis=[b[0]-a[0],b[1]-a[1]], delta=[a[0]-start[0],a[1]-start[1]]
      const det=cross(ray,axis)
      if (Math.abs(det)<.01) continue
      const t=cross(delta,axis)/det, u=cross(delta,ray)/det
      if (t<0 || t>1 || t>=nearest || u<0 || u>1) continue
      const candidate=interpolate(start,end,t)
      if (clearSegment(start,candidate,walkable)) {
        best=candidate
        nearest=t
      }
    }
    if (best) return best
    // Small foyers are polygons rather than corridor strokes. Walk halfway
    // across the clear space in the direction that the doorway faces.
    let length=0
    while (length<40 && walkable(start.map((value,axis)=>value-door.inward[axis]*(length+1)))) length++
    return start.map((value,axis)=>value-door.inward[axis]*length/2)
  }
  function centeredRun(a,b,c) {
    return axes.some(axis=>[a,b,c].every(point=>onAxis(point,axis))) ||
      joints.some(point=>distance(b,point)<.01)
  }
  function centerlineRoute(start,end) {
    const straight=Math.abs(start[0]-end[0])<.01 || Math.abs(start[1]-end[1])<.01
    if ((straight || sameAxis(start,end)) && clearSegment(start,end,walkable)) return [start,end]
    if (!axes.some(axis=>onAxis(start,axis)) || !axes.some(axis=>onAxis(end,axis))) return null
    const points=[start,end,...joints]
    const paths=[[start]]
    const lengths=points.map((_,i)=>i===0 ? 0 : Infinity)
    const open=new Set(points.map((_,i)=>i))
    while (open.size) {
      const index=[...open].reduce((a,b)=>lengths[a]<=lengths[b] ? a : b)
      if (!Number.isFinite(lengths[index])) return null
      if (index===1) return paths[index]
      open.delete(index)
      for (const other of open) {
        const point=points[index], next=points[other]
        const length=lengths[index]+distance(point,next)
        if (length>=lengths[other] || !sameAxis(point,next) || !clearSegment(point,next,walkable)) continue
        lengths[other]=length
        paths[other]=[...paths[index],next]
      }
    }
    return null
  }
  return {snap,doorApproach,cost,centeredRun,centerlineRoute}
}

function graphFor(level) {
  if (floorGraphs.has(level)) return floorGraphs.get(level)
  const plan=floorPlans.get(level)
  const walkable=isWalkable(plan)
  const network=corridorNetwork(plan,walkable)
  const cells=Array.from({length:cellCount},(_,index)=>{
    const point=toPoint(index)
    return walkable(point) ? network.snap(point) : null
  })
  const entrances=new Map()
  function addPortal(space,door,approach,position) {
    if (!approach || !walkable(approach)) return
    const x=Math.round((approach[0]-x0)/stride), z=Math.round((approach[1]-z0)/stride)
    let closest=Infinity, index
    for (let row=Math.max(0,z-3);row<=Math.min(rows-1,z+3);row++) {
      for (let col=Math.max(0,x-3);col<=Math.min(columns-1,x+3);col++) {
        const cell=row*columns+col
        if (!cells[cell]) continue
        const point=cells[cell]
        const cost=distance(approach,point)
        if (cost<closest && clearSegment(approach,point,walkable)) {
          closest=cost
          index=cell
        }
      }
    }
    if (index===undefined) return
    const portal={index,level,door,approach,center:position,space}
    entrances.set(space.id,portal)
    if (space.stairKey) {
      if (!stairs.has(space.stairKey)) stairs.set(space.stairKey,[])
      stairs.get(space.stairKey).push(portal)
    }
  }
  for (const space of plan.spaces) {
    const position=center(space.polygon)
    if (space.walkThrough) {
      addPortal(space,position,position,position)
      continue
    }
    const door=opening(space)
    if (door) addPortal(space,door.point,network.doorApproach(door),position)
  }
  for (const exit of plan.exits ?? []) {
    const {inward}=perimeterOpening(exit)
    const approach=exit.point.map((coordinate,i)=>coordinate+inward[i]*8)
    addPortal({...exit,wing:exit.building},exit.point,approach,exit.point)
  }
  const result={cells,walkable,entrances,network,edges:new Map()}
  floorGraphs.set(level,result)
  return result
}

class Queue {
  items=[]
  push(item) {
    const items=this.items
    let index=items.length
    items.push(item)
    while (index>0) {
      const parent=(index-1)>>1
      if (items[parent].priority<=item.priority) break
      items[index]=items[parent]
      index=parent
    }
    items[index]=item
  }
  pop() {
    const items=this.items
    const first=items[0]
    const last=items.pop()
    if (!items.length) return first
    let i=0
    while (i*2+1<items.length) {
      let child=i*2+1
      if (child+1<items.length && items[child+1].priority<items[child].priority) child++
      if (last.priority<=items[child].priority) break
      items[i]=items[child]
      i=child
    }
    items[i]=last
    return first
  }
}

const nodeFor=({index,level})=>level*cellCount+index
const levelFor=(node)=>Math.floor(node/cellCount)
const indexFor=(node)=>node%cellCount

function crossingEdges() {
  const edges=new Map()
  for (const portals of stairs.values()) {
    for (const a of portals) {
      const to=portals.filter(b=>Math.abs(a.level-b.level)===1)
      if (to.length) edges.set(nodeFor(a),{from:a,to})
    }
  }
  return edges
}

function shortestPath(origin,destination,transfers) {
  const start=nodeFor(origin), goal=nodeFor(destination)
  const costs=new Float64Array(cellCount*floorPlans.size).fill(Infinity)
  const parent=new Int32Array(costs.length).fill(-1)
  const queue=new Queue()
  const pointFor=(node)=>graphFor(levelFor(node)).cells[indexFor(node)]
  const endpoint=pointFor(goal)
  const priority=(node,cost)=>cost+distance(pointFor(node),endpoint)
  costs[start]=0
  queue.push({node:start,cost:0,priority:priority(start,0)})
  function relax(from,node,cost) {
    if (cost>=costs[node]) return
    costs[node]=cost
    parent[node]=from
    queue.push({node,cost,priority:priority(node,cost)})
  }
  while (queue.items.length) {
    const {node,cost}=queue.pop()
    if (cost!==costs[node]) continue
    if (node===goal) {
      const result=[]
      for (let current=goal;current>=0;current=parent[current]) result.push(current)
      return result.reverse()
    }
    const level=levelFor(node), index=indexFor(node)
    const col=index%columns, row=Math.floor(index/columns)
    const graph=graphFor(level)
    const point=graph.cells[index]
    let exits=graph.edges.get(index)
    if (!exits) {
      exits=[]
      for (let i=0;i<directions.length;i++) {
        const [dx,dz]=directions[i]
        if (col+dx<0 || col+dx>=columns || row+dz<0 || row+dz>=rows) continue
        const offset=dx+dz*columns
        if (!graph.cells[index+offset]) continue
        if (dx && dz && (!graph.cells[index+dx] || !graph.cells[index+dz*columns])) continue
        const next=graph.cells[index+offset]
        if (!clearSegment(point,next,graph.walkable)) continue
        exits.push([offset,graph.network.cost(point,next)])
      }
      graph.edges.set(index,exits)
    }
    for (const [offset,weight] of exits) relax(node,node+offset,cost+weight)
    for (const to of transfers.get(node)?.to ?? []) {
      relax(node,nodeFor(to),cost+96+distance(point,pointFor(nodeFor(to))))
    }
  }
  return null
}

function simplify(path,{walkable,network}) {
  if (path.length<3) return path
  const anchors=path.flatMap((point,i)=>i>0 && i<path.length-1 && network.centeredRun(path[i-1],point,path[i+1]) ? [i] : [])
  const distances=[0]
  for (let i=1;i<path.length;i++) distances.push(distances[i-1]+network.cost(path[i-1],path[i]))
  const result=[path[0]]
  for (let i=0;i<path.length-1;) {
    let next=path.length-1
    while (next>i+1) {
      const budget=distances[next]-distances[i]
      const skipsCenter=anchors.some(k=>k>i && k<next && distanceToSegment(path[k],path[i],path[next])>.1)
      if (!skipsCenter && clearSegment(path[i],path[next],walkable) && network.cost(path[i],path[next])<=budget*1.02+.45) break
      next--
    }
    const point=path[next]
    if (result.length>1 && distance(result.at(-1),point)<stride && distanceToSegment(point,result.at(-2),result.at(-1))<.02) result.pop()
    result.push(point)
    i=next
  }
  return result
}

function walkStep(entry,exit,passage,text,first,last) {
  const start = entry.floorLanding ? [] : first ? [entry.center, entry.door] : [entry.door]
  const end = exit.floorLanding ? [] : last ? [exit.door, exit.center] : [exit.door]
  const explicit=[...start,...passage,...end]
  const path=explicit.filter((p,i)=>i===0 || distance(p,explicit[i-1])>.1)
  return { level:entry.level,kind:'walk',text,path }
}

const levelName=(level)=>level===0 ? 'the ground floor' : `Floor ${level}`

function stepsFor(path,origin,destination,transfers) {
  const steps=[]
  let entry=origin, level=origin.level, nodes=[]
  function walkTo(exit,text,first,last) {
    const graph=graphFor(level)
    const passage=graph.network.centerlineRoute(entry.approach,exit.approach) ??
      simplify([entry.approach,...nodes.map(node=>graph.cells[indexFor(node)]),exit.approach],graph)
    const step=walkStep(entry,exit,passage,text,first,last)
    if (step.path.length<2 || (entry.space===exit.space && !first && !last)) return
    steps.push(step)
  }
  path.forEach((node,i)=>{
    nodes.push(node)
    const next=path[i+1]
    if (next===undefined || levelFor(next)===level) return
    const {from,to}=transfers.get(node)
    const arrival=to.find(portal=>nodeFor(portal)===next)
    walkTo(from,`Follow the corridor to the ${from.space.wing} stairs.`,entry===origin,false)
    steps.push({
      level,kind:'stairs',nextFloor:arrival.level,spaceId:from.space.id,
      text:`Take the ${from.space.wing} stairs ${arrival.level>level ? 'up' : 'down'} to ${levelName(arrival.level)}.`,
      path:[from.door,from.center],arrival:arrival.door,
    })
    level=arrival.level
    entry=arrival
    nodes=[]
  })
  const arrivedAtLanding = destination.floorLanding && entry !== origin && entry.space === destination.space
  walkTo(destination,arrivedAtLanding ? `Exit the stairs onto ${destination.name}.` : `Follow the corridor to ${destination.name}.`,entry===origin,true)
  return steps
}

export function buildingCRoute(from,to) {
  if (!from || !to || from.id===to.id) return null
  if (!floorPlans.has(from.level) || !floorPlans.has(to.level)) return null
  if (from.level===to.level && from.spaceId===to.spaceId) {
    return {steps:[],distance:0,message:'Both numbers share the same mapped room.'}
  }
  const start=graphFor(from.level).entrances.get(from.spaceId)
  const finish=graphFor(to.level).entrances.get(to.spaceId)
  const unavailable={ steps:[],distance:0,message:'A connected route is unavailable on the mapped corridors.' }
  if (!start || !finish) return unavailable
  const origin = from.floorLanding ? { ...start, floorLanding: true } : start
  const end = to.floorLanding ? { ...finish, floorLanding: true } : finish
  const corridor=origin.level===end.level ? graphFor(origin.level).network.centerlineRoute(origin.approach,end.approach) : null
  let steps
  if (corridor) {
    steps=[walkStep(origin,end,corridor,`Follow the corridor to ${to.name}.`,true,true)]
  } else {
    for (const level of floorPlans.keys()) graphFor(level)
    const transfers=crossingEdges()
    const path=shortestPath(origin,end,transfers)
    if (!path) return unavailable
    steps=stepsFor(path,origin,{...end,name:to.name},transfers)
  }
  const length=steps.reduce((sum,step)=>sum+step.path.slice(1).reduce((total,p,i)=>total+distance(p,step.path[i]),0),0)
  return {steps,distance:Math.round(length/unitsPerMetre)}
}

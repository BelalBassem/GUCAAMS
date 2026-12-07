import { bounds, center, courtyard, distance, distanceToSegment, floorBounds, floorPlans, inside, interpolate, opening,
  outline, reserved, unitsPerMetre } from './buildingC.js'

const stride=4
const [x0,z0,x1,z1]=floorBounds
const columns=Math.ceil((x1-x0)/stride)+1, rows=Math.ceil((z1-z0)/stride)+1
const cellCount=columns*rows
const diagonal=Math.SQRT2*stride
const directions=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]]
const stairs=new Map()
const floorGraphs=new Map()
const toPoint=(index)=>[x0+(index%columns)*stride,z0+Math.floor(index/columns)*stride]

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
  const obstructions=plan.spaces.map(({polygon})=>cachedPolygon(polygon))
  const closed=cachedPolygon(plan.level===3 ? reserved : courtyard)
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

function graphFor(level) {
  if (floorGraphs.has(level)) return floorGraphs.get(level)
  const plan=floorPlans.get(level)
  const walkable=isWalkable(plan)
  const cells=new Uint8Array(cellCount)
  for (let index=0;index<cells.length;index++) cells[index]=Number(walkable(toPoint(index)))
  const entrances=new Map()
  for (const space of plan.spaces) {
    const door=opening(space)
    if (!door) continue
    const approach=door.point.map((value,axis)=>value-door.inward[axis]*1.5)
    if (!walkable(approach)) continue
    const x=Math.round((approach[0]-x0)/stride), z=Math.round((approach[1]-z0)/stride)
    let closest=Infinity, index
    for (let row=Math.max(0,z-3);row<=Math.min(rows-1,z+3);row++) {
      for (let col=Math.max(0,x-3);col<=Math.min(columns-1,x+3);col++) {
        const cell=row*columns+col
        if (!cells[cell]) continue
        const point=toPoint(cell)
        const cost=distance(approach,point)
        if (cost<closest && clearSegment(approach,point,walkable)) {
          closest=cost
          index=cell
        }
      }
    }
    if (index===undefined) continue
    const portal={index,level,door:door.point,approach,center:center(space.polygon),space}
    entrances.set(space.id,portal)
    if (space.stairKey) {
      if (!stairs.has(space.stairKey)) stairs.set(space.stairKey,[])
      stairs.get(space.stairKey).push(portal)
    }
  }
  const result={cells,walkable,entrances,edges:new Uint16Array(cellCount)}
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

const nodeFor=({index,level})=>(level-1)*cellCount+index
const levelFor=(node)=>Math.floor(node/cellCount)+1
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
  const endpoint=toPoint(destination.index)
  const priority=(node,cost)=>cost+distance(toPoint(indexFor(node)),endpoint)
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
    const point=toPoint(index)
    let exits=graph.edges[index]
    if (!exits) {
      exits=256
      for (let i=0;i<directions.length;i++) {
        const [dx,dz]=directions[i]
        if (col+dx<0 || col+dx>=columns || row+dz<0 || row+dz>=rows) continue
        const offset=dx+dz*columns
        if (!graph.cells[index+offset]) continue
        if (dx && dz && (!graph.cells[index+dx] || !graph.cells[index+dz*columns])) continue
        if (!clearSegment(point,toPoint(index+offset),graph.walkable)) continue
        exits|=1<<i
      }
      graph.edges[index]=exits
    }
    for (let i=0;i<directions.length;i++) {
      if (!(exits & (1<<i))) continue
      const [dx,dz]=directions[i]
      const offset=dx+dz*columns
      relax(node,node+offset,cost+(dx && dz ? diagonal : stride))
    }
    for (const to of transfers.get(node)?.to ?? []) {
      relax(node,nodeFor(to),cost+96+distance(point,toPoint(to.index)))
    }
  }
  return null
}

function simplify(path,walkable) {
  if (path.length<3) return path
  const result=[path[0]]
  for (let i=0;i<path.length-1;) {
    let next=Math.min(i+30,path.length-1)
    while (next>i+1 && !clearSegment(path[i],path[next],walkable)) next--
    result.push(path[next])
    i=next
  }
  return result
}

function stepsFor(path,origin,destination,transfers) {
  const steps=[]
  let entry=origin, level=origin.level, nodes=[]
  function walkTo(exit,text,first,last) {
    const passage=simplify([entry.approach,...nodes.map(node=>toPoint(indexFor(node))),exit.approach],graphFor(level).walkable)
    const explicit=[...(first ? [entry.center] : []),entry.door,...passage,exit.door,...(last ? [exit.center] : [])]
    const points=explicit.filter((p,i)=>i===0 || distance(p,explicit[i-1])>.1)
    if (points.length<2 || (entry.space===exit.space && !first && !last)) return
    steps.push({ level,kind:'walk',text,path:points })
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
      text:`Take the ${from.space.wing} stairs ${arrival.level>level ? 'up' : 'down'} to Floor ${arrival.level}.`,
      path:[from.door,from.center],arrival:arrival.door,
    })
    level=arrival.level
    entry=arrival
    nodes=[]
  })
  walkTo(destination,`Follow the corridor to ${destination.name}.`,entry===origin,true)
  return steps
}

export function buildingCRoute(from,to) {
  if (!from || !to || from.id===to.id) return null
  if (!floorPlans.has(from.level) || !floorPlans.has(to.level)) return null
  if (from.level===to.level && from.spaceId===to.spaceId) {
    return {steps:[],distance:0,message:'Both numbers share the same mapped room.'}
  }
  const origin=graphFor(from.level).entrances.get(from.spaceId)
  const end=graphFor(to.level).entrances.get(to.spaceId)
  const unavailable={ steps:[],distance:0,message:'A connected route is unavailable on the mapped corridors.' }
  if (!origin || !end) return unavailable
  for (const level of floorPlans.keys()) graphFor(level)
  const transfers=crossingEdges()
  const path=shortestPath(origin,end,transfers)
  if (!path) return unavailable
  const steps=stepsFor(path,origin,{...end,name:to.name},transfers)
  const length=steps.reduce((sum,step)=>sum+step.path.slice(1).reduce((total,p,i)=>total+distance(p,step.path[i]),0),0)
  return {steps,distance:Math.round(length/unitsPerMetre)}
}

import { useEffect, useRef, useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import { bounds, center, distance, floorBounds, floorPlans, floorVoid, floorWalls, inside, mapPalette as colors, opening,
  outline,perimeterOpening,unitsPerMetre,visibleRouteParts,wingPositions } from './buildingC.js'
import { floorLabel } from './campusPlaces.js'
import { animateRoute } from './campusRouteTrace.js'

export default function CampusFloorPlan({ level,places,route,activeStep,replay,selected,onPick }) {
  const canvasRef=useRef(null)
  const [zoom,setZoom]=useState(1)
  const [pan,setPan]=useState([0,0])
  const interaction=useRef(null)
  const transform=useRef(null)

  useEffect(()=>{
    const canvas=canvasRef.current
    const ctx=canvas.getContext('2d')
    if (!ctx) return
    const cached=document.createElement('canvas')
    const bg=cached.getContext('2d')
    if (!bg) return
    const plan=floorPlans.get(level)
    const [x0,z0,x1,z1]=floorBounds
    const {current,previous,preview}=visibleRouteParts(route,activeStep,level)
    const walls=floorWalls(plan)
    let project,scale,progress
    function trace(context,points,color,width) {
      if (points.length<2) return
      context.beginPath()
      points.forEach((p,i)=>i ? context.lineTo(...project(p)) : context.moveTo(...project(p)))
      context.lineJoin='round'
      context.lineCap='round'
      context.lineWidth=width
      context.strokeStyle=color
      context.stroke()
    }
    function label(context,title,point,foreground,fill,font=10) {
      const [x,y]=project(point)
      context.font=`600 ${font}px system-ui`
      context.textAlign='center'
      context.textBaseline='middle'
      if (fill) {
        const w=context.measureText(title).width+12
        context.fillStyle=fill
        context.beginPath()
        context.roundRect(x-w/2,y-font*.75,w,font*1.5,3)
        context.fill()
      }
      context.fillStyle=foreground
      context.fillText(title,x,y)
    }
    function render() {
      if (!project) return
      ctx.save()
      ctx.resetTransform()
      ctx.drawImage(cached,0,0)
      ctx.restore()
      for (const step of [...previous,...preview,...(current ? [current] : [])]) {
        trace(ctx,step.path,'#fffaf0',7)
        trace(ctx,step.path,step===current ? colors.preview : previous.includes(step) ? colors.visited : colors.route,4)
      }
      if (progress && current) {
        const {point,index}=progress
        trace(ctx,[...current.path.slice(0,index+1),point],colors.route,4.5)
        ctx.beginPath()
        ctx.arc(...project(point),5.5,0,2*Math.PI)
        ctx.fillStyle=colors.route
        ctx.fill()
        ctx.lineWidth=1.8
        ctx.strokeStyle='white'
        ctx.stroke()
      }
      for (const [role,place] of Object.entries(places)) {
        if (place?.level!==level) continue
        const room=plan.spaces.find(space=>space.id===place.spaceId)
        const point=room ? (place.floorLanding ? opening(room)?.point : center(room.polygon)) : plan.exits?.find(exit=>exit.id===place.spaceId)?.point
        if (!point) continue
        ctx.beginPath()
        ctx.arc(...project(point),4.5,0,2*Math.PI)
        ctx.fillStyle=colors[role]
        ctx.fill()
        label(ctx,`${role==='from' ? 'From' : 'To'} · ${place.name}`,[point[0],point[1]-14],'#fff',colors[role],12)
      }
      if (selected) {
        const space=plan.spaces.find(space=>space.id===selected.spaceId)
        const point=space ? center(space.polygon) : plan.exits?.find(exit=>exit.id===selected.spaceId)?.point
        if (point) label(ctx,selected.name,point,'#fff','#35544f',12)
      }
    }
    function rebuild() {
      const {clientWidth:width,clientHeight:height}=canvas
      if (!width || !height) return
      const ratio=Math.min(window.devicePixelRatio,2)
      canvas.width=cached.width=Math.round(width*ratio)
      canvas.height=cached.height=Math.round(height*ratio)
      ctx.scale(ratio,ratio)
      bg.scale(ratio,ratio)
      scale=Math.min((width-38)/(x1-x0),(height-40)/(z1-z0))*zoom
      const offset=[width/2+pan[0]-(x0+x1)/2*scale,height/2+pan[1]-(z0+z1)/2*scale]
      project=([x,z])=>[offset[0]+x*scale,offset[1]+z*scale]
      transform.current={offset,scale}

      function shape(polygon,color) {
        bg.beginPath()
        polygon.forEach((p,i)=>i ? bg.lineTo(...project(p)) : bg.moveTo(...project(p)))
        bg.closePath()
        bg.fillStyle=color
        bg.fill()
      }
      bg.fillStyle=colors.backdrop
      bg.fillRect(0,0,width,height)
      shape(outline,colors.slab)
      for (const {points,width} of plan.corridors) trace(bg,points,colors.walk,width*scale)
      for (const area of plan.openAreas) shape(area,colors.walk)
      const hole=floorVoid(level)
      if (hole) shape(hole,level===3 ? colors.reserved : colors.backdrop)
      for (const room of plan.spaces) {
        shape(room.polygon,colors[room.type] ?? colors.room)
        if (room.type==='stairs') {
          const door=opening(room)
          const length=Math.max(...room.polygon.map(p=>(p[0]-door.point[0])*door.inward[0]+(p[1]-door.point[1])*door.inward[1]))
          const parallel=[-door.inward[1],door.inward[0]]
          for (let i=1;i<=8;i++) {
            const point=door.point.map((v,axis)=>v+door.inward[axis]*length*(.13+i*.074))
            const half=door.width*.44
            trace(bg,[point.map((v,i)=>v-parallel[i]*half),point.map((v,i)=>v+parallel[i]*half)],'#81928b',.85)
          }
        }
      }
      for (const {a,b,kind,width} of walls) trace(bg,[a,b],kind==='restricted' ? colors.closed : colors.wall,Math.max(.9,width*scale))
      for (const exit of plan.exits ?? []) {
        const {a,b}=perimeterOpening(exit)
        trace(bg,[a,b],colors.from,2.5)
      }
      for (const room of plan.spaces) {
        const title=room.labels.join(' / ') || {bathroom:'WC',elevator:'Lift',mpc:'MPC'}[room.type]
        if (!title) continue
        const [a,,c]=bounds(room.polygon)
        if (room.walkThrough || (c-a)*scale > title.length*4.6) label(bg,title,center(room.polygon),'#314943',null,room.walkThrough ? 13 : 10)
      }
      for (const [wing,point] of wingPositions) {
        if (wing!=='C1' || (level>0 && level<3)) label(bg,wing,point,'#34534e','#f5f8f7',11)
      }
      if (level===3) label(bg,'Reserved · No access',[603,569],'#fff','#7b5349',13)
      if (level===0) label(bg,'Blocked',[570,762],'#fff','#7b5349',10)
      render()
    }
    const observer=new ResizeObserver(rebuild)
    observer.observe(canvas)
    rebuild()
    const stop=current ? animateRoute(current.path.map(p=>p.map(v=>v/unitsPerMetre)),(point,index)=>{
      progress={point:point.map(v=>v*unitsPerMetre),index}
      render()
    }) : ()=>{}
    return ()=>{
      stop()
      observer.disconnect()
    }
  },[level,places,route,activeStep,replay,zoom,pan,selected])

  const changeZoom=(delta)=>{
    const next=Math.min(4,Math.max(1,zoom*delta))
    if (next===1) setPan([0,0])
    setZoom(next)
  }

  return (
    <div className="relative">
      <canvas ref={canvasRef} role="img" aria-label={`Floor plan of Building C, ${floorLabel(level)}`}
        className="block h-[clamp(23rem,62vh,43rem)] w-full touch-none bg-[#e8eeef]"
        onPointerDown={(event)=>{
          interaction.current={start:[event.clientX,event.clientY],pan}
          if (zoom>1) event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event)=>{
          const pointer=interaction.current
          if (zoom===1 || !pointer) return
          const limit=event.currentTarget.clientWidth*(zoom-1)/2
          setPan(pointer.pan.map((v,i)=>Math.max(-limit,Math.min(limit,v+[event.clientX,event.clientY][i]-pointer.start[i]))))
        }}
        onPointerUp={(event)=>{
          const pointer=interaction.current
          interaction.current=null
          if (!pointer || Math.hypot(event.clientX-pointer.start[0],event.clientY-pointer.start[1])>5 || !transform.current) return
          const rect=event.currentTarget.getBoundingClientRect()
          const {offset,scale}=transform.current
          const point=[event.clientX-rect.left,event.clientY-rect.top].map((v,i)=>(v-offset[i])/scale)
          const plan=floorPlans.get(level)
          const exit=plan.exits?.find(exit=>distance(point,exit.point)<exit.width/2+7)
          onPick(exit?.id ?? plan.spaces.find(space=>(space.type==='room' || space.walkThrough) && inside(point,space.polygon))?.id ?? null)
        }}
        onPointerCancel={()=>{ interaction.current=null }} />
      <span aria-hidden="true" className="pointer-events-none absolute left-3 top-3 rounded-full border border-[#aabbb7] bg-white/90 px-2.5 py-1 text-xs font-semibold text-[#42605a]">N ↑</span>
      <div className="absolute right-3 top-3 flex gap-1">
        <Button size="sm" aria-label="Zoom in" onClick={()=>changeZoom(1.24)}>+</Button>
        <Button size="sm" aria-label="Zoom out" onClick={()=>changeZoom(1/1.24)}>−</Button>
        <Button size="sm" aria-label="Fit floor" onClick={()=>{ setZoom(1);setPan([0,0]) }}>Fit</Button>
      </div>
    </div>
  )
}

import { useEffect, useRef } from 'react'
import { floorLayout } from './campusInterior.js'
import { campusWing, wingsInComplex } from './campusFloors.js'
import { bounds, footprints } from './campusSite.js'

export default function CampusFloorPlan({ view, route, activeStep }) {
  const canvasRef = useRef(null)
  useEffect(() => {
    const canvas = canvasRef.current
    const wings = wingsInComplex(view.building)
    const sections = view.building === 'A' ? ['A2', 'A6'] : wings
    const currentStep = route?.steps[activeStep]
    const focusedWing = currentStep?.section && currentStep.view.building === view.building && currentStep.view.level === view.level
      ? footprints.get(campusWing(currentStep.section)) : null
    const [x0,z0,x1,z1] = bounds(focusedWing?.rings[0] ?? wings.flatMap((wing) => footprints.get(wing)?.rings[0] ?? []))
    const layouts = sections.map((wing) => floorLayout(wing,view.level)).filter(Boolean)
    const steps = activeStep < 0 ? route?.steps ?? [] : [route?.steps[activeStep]].filter(Boolean)
    function draw() {
      const { clientWidth: width, clientHeight: height } = canvas
      if (!width || !height) return
      const ratio = Math.min(window.devicePixelRatio,2)
      canvas.width = width*ratio
      canvas.height = height*ratio
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.scale(ratio,ratio)
      const scale = Math.min((width-24)/(x1-x0),(height-24)/(z1-z0))
      const pixel = ([x,z]) => [(x-(x0+x1)/2)*scale+width/2,(z-(z0+z1)/2)*scale+height/2]
      const rect = (layout,u,v,w,d,color) => {
        const a = pixel(layout.world(u-w/2,v-d/2))
        const b = pixel(layout.world(u+w/2,v+d/2))
        ctx.fillStyle = color
        ctx.fillRect(a[0],a[1],b[0]-a[0],b[1]-a[1])
        ctx.strokeStyle = '#88918e'
        ctx.strokeRect(a[0],a[1],b[0]-a[0],b[1]-a[1])
      }
      const text = (label,point,max) => {
        if (max < 13) return
        ctx.fillStyle = '#27343a'
        ctx.font = '11px system-ui'
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(label,...pixel(point),max)
      }
      for (const layout of layouts) {
        rect(layout,layout.length/2,layout.mid,layout.length,layout.passage,'#f4f0e7')
        for (const room of layout.rooms) {
          rect(layout,room.u,room.v,room.bay,room.bank,'#e5ebe8')
          const [x,y] = pixel(room.door)
          ctx.fillStyle = '#f4f0e7'
          ctx.fillRect(x-2,y-2,4,4)
          text(room.room.name,room.point,(layout.vertical ? room.bank : room.bay)*scale-3)
        }
        if (layout.stair) {
          const { u,v } = layout.stair
          rect(layout,u,v,layout.shaftLength,layout.bank,'#dfddd1')
          for (let i=1;i<9;i++) rect(layout,u+layout.shaftLength*(i/9-.5),v,.045,layout.bank,'#88918e')
        }
        if (layout.lift) rect(layout,layout.lift.u,layout.lift.v,1.8,1.8,'#cbd6db')
      }
      for (const step of steps) {
        if (step.view?.building !== view.building || step.view?.level !== view.level || !step.path.length) continue
        ctx.beginPath()
        step.path.forEach((point,index) => index ? ctx.lineTo(...pixel(point)) : ctx.moveTo(...pixel(point)))
        ctx.lineWidth = 3
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.strokeStyle = '#b74f21'
        ctx.stroke()
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    draw()
    return () => observer.disconnect()
  }, [view, route, activeStep])
  return <canvas ref={canvasRef} aria-label="Schematic 2D floor plan" role="img" className="block h-80 w-full bg-surface-sunken" />
}

import { useEffect, useRef } from 'react'
import { animateRoute } from './campusRouteTrace.js'
import { campusWing } from './campusFloors.js'
import { campusLandmarks } from './campusLandmarks.js'
import { bounds, center, footprints, map } from './campusSite.js'
import { exteriorColors as colors, fieldMarkings, landSurfaces, pavedAreas, plantings, roofColor, solarArrays, trackRing } from './campusExterior.js'
import { cn } from '../../utils/cn.js'

const [x0,z0,x1,z1] = bounds(map.boundary)
const position = ([x,z]) => [(x-x0)/(x1-x0),(z-z0)/(z1-z0)]

function mapLabelPosition(point) {
  const [x,y] = position(point)
  return {
    left: `${x*100}%`, top: `${y*100}%`,
    translate: `${x < .075 ? '0' : '-50%'} ${y > .95 ? '-100%' : '-50%'}`,
  }
}

export default function CampusOverviewMap({ places,route,activeStep,replay }) {
  const canvas = useRef(null)
  useEffect(() => {
    const step = route?.steps[activeStep]
    const path = (activeStep < 0 || step?.outdoor) ? step?.path ?? route?.path ?? [] : []
    const element = canvas.current
    const ctx = element.getContext('2d')
    if (!ctx) return
    const terrain = document.createElement('canvas')
    const background = terrain.getContext('2d')
    if (!background) return
    let progress, pixel

    function draw() {
      if (!pixel) return
      ctx.save()
      ctx.resetTransform()
      ctx.drawImage(terrain,0,0)
      ctx.restore()
      function line(points,stroke,weight) {
        ctx.beginPath()
        points.forEach((point,index) => index ? ctx.lineTo(...pixel(point)) : ctx.moveTo(...pixel(point)))
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.lineWidth = weight
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
      if (path.length < 2) return
      for (const entry of route?.steps.slice(0,Math.max(0,activeStep)).filter((entry) => entry.outdoor) ?? []) {
        line(entry.path,'#fff6e6',6)
        line(entry.path,'#d54b1c',3.5)
      }
      line(path,'#fff6e6',6)
      line(path,step ? '#966450' : '#d54b1c',3.5)
      if (!progress) return
      line([...path.slice(0,progress.index+1),progress.position],'#ee531e',4)
      ctx.beginPath()
      ctx.arc(...pixel(progress.position),6,0,Math.PI*2)
      ctx.fillStyle = '#df4a1b'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#fff'
      ctx.stroke()
    }

    function resize() {
      const { clientWidth: width,clientHeight: height } = element
      if (!width || !height) return
      const ratio = Math.min(window.devicePixelRatio,2)
      element.width = terrain.width = Math.round(width*ratio)
      element.height = terrain.height = Math.round(height*ratio)
      ctx.scale(ratio,ratio)
      background.scale(ratio,ratio)
      pixel = (point) => position(point).map((fraction,index) => fraction*(index ? height : width))
      function shape(points) {
        points.forEach((point,i) => i ? background.lineTo(...pixel(point)) : background.moveTo(...pixel(point)))
      }
      function fill(rings,color) {
        background.beginPath()
        rings.forEach(shape)
        background.fillStyle = color
        background.fill('evenodd')
      }
      background.fillStyle = '#7d7764'
      background.fillRect(0,0,width,height)
      fill([map.boundary],colors.sand)
      for (const ring of pavedAreas) fill([ring],colors.pavement)
      for (const { ring,color } of landSurfaces) fill([ring],color)
      background.lineJoin = 'round'
      background.lineCap = 'round'
      for (const [wide,points] of map.paths) {
        background.beginPath()
        shape(points)
        background.strokeStyle = wide ? colors.road : colors.walk
        background.lineWidth = (wide ? 7.2 : 1.75)*width/(x1-x0)
        background.stroke()
      }
      fill([trackRing(39)],colors.curb)
      fill([trackRing(35.6)],colors.track)
      fill([trackRing(28.7)],colors.field)
      for (const points of fieldMarkings) {
        background.beginPath()
        shape(points)
        background.strokeStyle = '#a9ad84'
        background.lineWidth = .5
        background.stroke()
      }
      for (const { x,z,size,color } of plantings) {
        background.beginPath()
        background.arc(...pixel([x,z]),size*width/(x1-x0),0,Math.PI*2)
        background.fillStyle = color
        background.fill()
      }
      for (const [,name,height,rings] of map.buildings) {
        fill(rings.map((ring) => ring.map(([x,z]) => [x+height*.38,z-height*.51])),'#3b392e38')
        fill(rings,roofColor(name,height))
      }
      for (const { x,z,width,depth } of solarArrays) {
        const a = pixel([x-width/2,z-depth/2]), b = pixel([x+width/2,z+depth/2])
        background.fillStyle = '#3d5053'
        background.fillRect(a[0],a[1],b[0]-a[0],b[1]-a[1])
      }
      draw()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    resize()
    const stop = step?.outdoor ? animateRoute(path,(point,index) => {
      progress = { position:point,index }
      draw()
    }) : () => {}
    return () => {
      stop()
      observer.disconnect()
    }
  }, [route,activeStep,replay])
  const shared = places.from && places.to && campusWing(places.from.building) === campusWing(places.to.building)
  return (
    <div className="relative">
      <canvas ref={canvas} role="img" aria-label="Top-down campus exterior map" className="block aspect-[1.078] w-full bg-[#7d7764]" />
      {campusLandmarks.filter((place) => place.mapLabel).map(({ id, name, mapLabel, position: point }) => (
        <span key={id} title={name} className="absolute whitespace-nowrap rounded-sm bg-[#273c32] px-1.5 py-0.5 text-caption font-semibold text-white"
          style={mapLabelPosition(point)}>{mapLabel}</span>
      ))}
      {Object.entries(places).map(([role,place]) => {
        if (!place || (shared && role === 'to')) return null
        const key = campusWing(place.building)
        const footprint = footprints.get(key)
        const location = route?.path?.at(role === 'from' ? 0 : -1) ?? place.position ?? map.points[place.id] ?? (footprint && center(footprint.rings[0]))
        if (!location) return null
        return (
          <span key={role} className={cn('pointer-events-none absolute whitespace-nowrap rounded-sm px-1.5 py-0.5 text-caption font-semibold text-white shadow-sm',role === 'to' ? 'bg-ember-600' : 'bg-graphite-900')}
            style={mapLabelPosition(location)}>{shared ? 'From · To' : role === 'from' ? 'From' : 'To'}</span>
        )
      })}
    </div>
  )
}

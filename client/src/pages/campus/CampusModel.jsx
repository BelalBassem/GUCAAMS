import { useEffect, useRef, useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import { createBuildingCScene } from './buildingCScene.js'
import { floorLabel } from './campusPlaces.js'

export default function CampusModel({ level,places,route,activeStep,replay,selected,onPick,onUnavailable }) {
  const canvas=useRef(null)
  const scene=useRef(null)
  const callbacks=useRef({onPick,onUnavailable})
  const overhead=useRef(true)
  const [top,setTop]=useState(true)

  useEffect(()=>{
    callbacks.current={onPick,onUnavailable}
  },[onPick,onUnavailable])

  useEffect(()=>{
    const element=canvas.current
    function lost(event) {
      event.preventDefault()
      callbacks.current.onUnavailable()
    }
    element.addEventListener('webglcontextlost',lost)
    try {
      scene.current=createBuildingCScene(element,{level,top:overhead.current,onPick:id=>callbacks.current.onPick(id)})
    } catch {
      callbacks.current.onUnavailable()
    }
    return ()=>{
      element.removeEventListener('webglcontextlost',lost)
      scene.current?.dispose()
      scene.current=null
    }
  },[level])

  useEffect(()=>{
    scene.current?.drawRoute({places,route,activeStep,selected})
  },[level,places,route,activeStep,replay,selected])

  return (
    <div className="relative">
      <canvas ref={canvas} role="img" aria-label={`3D model of Building C, ${floorLabel(level)}`}
        className="block h-[clamp(24rem,62vh,43rem)] w-full touch-none bg-[#e8eeef]" />
      <div className="absolute right-3 top-3 flex gap-1 sm:gap-1.5">
        <Button size="sm" onClick={()=>scene.current?.zoom(1.24)} aria-label="Zoom in">+</Button>
        <Button size="sm" onClick={()=>scene.current?.zoom(1/1.24)} aria-label="Zoom out">−</Button>
        <Button size="sm" onClick={()=>scene.current?.setCamera(top)} aria-label="Fit floor">Fit</Button>
        <Button size="sm" onClick={()=>{
          overhead.current=!top
          setTop(!top)
          scene.current?.setCamera(!top)
        }}>{top ? '3D view' : 'Top view'}</Button>
      </div>
      <span aria-hidden="true" className="pointer-events-none absolute left-3 top-3 rounded-full border border-[#aabbb7] bg-white/90 px-2.5 py-1 text-xs font-semibold text-[#42605a]">N ↑</span>
    </div>
  )
}

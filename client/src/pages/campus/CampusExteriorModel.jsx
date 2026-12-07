import { useEffect, useRef, useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import { createCampusScene } from './campusScene.js'

export default function CampusExteriorModel({ places,route,activeStep,replay,onUnavailable }) {
  const canvas=useRef(null)
  const scene=useRef(null)
  const topView=useRef(true)
  const [top,setTop]=useState(true)
  const [view,setView]=useState(null)

  useEffect(()=>{
    const element=canvas.current
    function lost(event) {
      event.preventDefault()
      onUnavailable(true)
    }
    element.addEventListener('webglcontextlost',lost)
    try {
      scene.current=createCampusScene(element,view,places,route,activeStep<0 ? null : activeStep,building=>setView({building}))
      scene.current.cameraView(topView.current)
    } catch {
      onUnavailable(true)
    }
    return ()=>{
      element.removeEventListener('webglcontextlost',lost)
      scene.current?.dispose()
      scene.current=null
    }
  },[places,route,activeStep,replay,view,onUnavailable])

  function fit() {
    setView(null)
    scene.current?.cameraView(top)
  }

  return (
    <div className="relative">
      <canvas ref={canvas} role="img" aria-label="Interactive 3D campus exterior"
        className="block aspect-[1.078] w-full touch-none bg-[#7d7764]" />
      <div className="absolute right-3 top-3 flex flex-wrap justify-end gap-1">
        <Button size="sm" onClick={()=>scene.current?.zoom(1/1.3)} aria-label="Zoom out">−</Button>
        <Button size="sm" onClick={()=>scene.current?.zoom(1.3)} aria-label="Zoom in">+</Button>
        <Button size="sm" onClick={fit}>Fit campus</Button>
        <Button size="sm" onClick={()=>{
          topView.current=!top
          setTop(!top)
          scene.current?.cameraView(!top)
        }}>{top ? 'Angled view' : 'Top view'}</Button>
      </div>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import { createCampusScene } from './campusScene.js'

export default function CampusModel({ view, endpoints, route, activeStep, onBuilding, onUnavailable }) {
  const canvas = useRef(null)
  const scene = useRef(null)
  const callbacks = useRef({ onBuilding, onUnavailable })
  const topView = useRef(true)
  const [top, setTop] = useState(true)

  useEffect(() => {
    callbacks.current = { onBuilding, onUnavailable }
  }, [onBuilding, onUnavailable])

  useEffect(() => {
    const element = canvas.current
    const lost = (event) => {
      event.preventDefault()
      callbacks.current.onUnavailable()
    }
    element.addEventListener('webglcontextlost', lost)
    try {
      scene.current = createCampusScene(element, view, endpoints, route, activeStep, (building) => callbacks.current.onBuilding(building))
      scene.current.cameraView(topView.current)
    } catch {
      callbacks.current.onUnavailable()
    }
    return () => {
      element.removeEventListener('webglcontextlost', lost)
      scene.current?.dispose()
      scene.current = null
    }
  }, [view, endpoints, route, activeStep])

  function changeView() {
    topView.current = !top
    scene.current?.cameraView(!top)
    setTop(!top)
  }

  return (
    <div className="relative">
      <canvas
        ref={canvas}
        role="img"
        aria-label={view?.level != null ? 'Schematic 3D floor cutaway' : 'Interactive 3D campus exterior'}
        className={`block w-full touch-none ${view?.level != null ? 'h-[clamp(20rem,52vh,36rem)]' : 'aspect-[1.07] h-auto'}`}
      />
      <div className="absolute right-3 top-3 flex gap-1.5">
        <Button size="sm" onClick={() => scene.current?.zoom(1 / 1.3)} aria-label="Zoom out">−</Button>
        <Button size="sm" onClick={() => scene.current?.zoom(1.3)} aria-label="Zoom in">+</Button>
        <Button size="sm" onClick={changeView}>{top ? 'Angled view' : 'Top view'}</Button>
      </div>
    </div>
  )
}

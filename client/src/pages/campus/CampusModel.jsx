import { useEffect, useRef, useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import { createCampusScene } from './campusScene.js'

export default function CampusModel({ view, endpoints, onBuilding, onUnavailable }) {
  const canvas = useRef(null)
  const scene = useRef(null)
  const callbacks = useRef({ onBuilding, onUnavailable })
  const topView = useRef(false)
  const [top, setTop] = useState(false)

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
      scene.current = createCampusScene(element, view, endpoints, (building) => callbacks.current.onBuilding(building))
      if (topView.current) scene.current.cameraView(true)
    } catch {
      callbacks.current.onUnavailable()
    }
    return () => {
      element.removeEventListener('webglcontextlost', lost)
      scene.current?.dispose()
      scene.current = null
    }
  }, [view, endpoints])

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
        aria-label={view ? 'Schematic 3D floor cutaway' : 'Interactive 3D campus exterior'}
        className="block h-[min(52vh,34rem)] min-h-72 w-full touch-none"
      />
      <div className="absolute right-3 top-3">
        <Button size="sm" onClick={changeView}>{top ? 'Angled view' : 'Top view'}</Button>
      </div>
    </div>
  )
}

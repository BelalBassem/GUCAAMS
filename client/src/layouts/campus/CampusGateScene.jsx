import { useEffect, useRef, useState } from 'react'
import { cn } from '../../utils/cn.js'
import { createGateScene } from './gateScene.js'

/**
 * The 3D gate (three.js), loaded only by CampusStage, so three.js stays out of
 * the app's main bundle. It fades in over the flat drawing once built.
 *
 * hour: time of day in Cairo · view: 'gate' | 'booth' | 'inside' (the hub's background, still) · mood: see campusTransition.js
 * phase: 'entering' | 'leaving' plays that sequence once, then calls onPhaseDone()
 * onReady(): built and drawn · onUnavailable(): no WebGL, keep the drawing
 */
export default function CampusGateScene({ hour, view, mood, phase, onPhaseDone, onReady, onUnavailable }) {
  const canvasRef = useRef(null)
  const gateRef = useRef(null)
  const [ready, setReady] = useState(false)
  // The latest callbacks, so the effects below don't restart when they change.
  const callbacks = useRef({})
  callbacks.current = { onPhaseDone, onReady, onUnavailable }

  useEffect(() => {
    const canvas = canvasRef.current
    let cancelled = false
    let gate = null
    const observer = new ResizeObserver(() => gate?.resize())
    // The signs are drawn with Geist, so wait for the font first.
    ;(document.fonts?.ready ?? Promise.resolve()).then(() => {
      if (cancelled) return
      try {
        gate = createGateScene(canvas)
      } catch {
        callbacks.current.onUnavailable?.()
        return
      }
      gateRef.current = gate
      gate.setHour(hour)
      gate.setView(view, true)
      gate.resize()
      observer.observe(canvas)
      setReady(true)
      callbacks.current.onReady?.()
    })
    return () => {
      cancelled = true
      observer.disconnect()
      gate?.dispose()
      gateRef.current = null
    }
    // Built once; later changes go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (ready) gateRef.current.setMood(mood)
  }, [ready, mood])

  useEffect(() => {
    if (ready && !phase) gateRef.current.setView(view)
  }, [ready, view, phase])

  // Play a sequence once. A click or a key finishes it at once.
  useEffect(() => {
    if (!ready || !phase) return undefined
    const gate = gateRef.current
    const skip = () => gate.skip()
    window.addEventListener('pointerdown', skip)
    window.addEventListener('keydown', skip)
    let active = true
    ;(phase === 'entering' ? gate.enter() : gate.leave()).then(() => {
      if (active) callbacks.current.onPhaseDone?.()
    })
    return () => {
      active = false
      window.removeEventListener('pointerdown', skip)
      window.removeEventListener('keydown', skip)
    }
  }, [ready, phase])

  // The camera drifts a little with the pointer while a sign-in page is at
  // rest. Behind the hub it stays still.
  useEffect(() => {
    if (!ready || phase || view === 'inside') return undefined
    const move = (event) => gateRef.current?.setPointer((event.clientX / window.innerWidth) * 2 - 1, (event.clientY / window.innerHeight) * 2 - 1)
    window.addEventListener('pointermove', move)
    return () => window.removeEventListener('pointermove', move)
  }, [ready, phase, view])

  return <canvas ref={canvasRef} className={cn('absolute inset-0 size-full transition-opacity duration-500', ready ? 'opacity-100' : 'opacity-0')} />
}

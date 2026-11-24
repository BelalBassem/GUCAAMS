import { Suspense, lazy, useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { setCampusPhase, useCampus } from '../../context/campusTransition.js'
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { PUBLIC_ROUTES, SIGNPOST_PATH } from '../../routes/routeConfig.js'
import { cn } from '../../utils/cn.js'
import GateIllustration from './GateIllustration.jsx'
import { cairoHour } from './campusTime.js'

const CampusGateScene = lazy(() => import('./CampusGateScene.jsx'))
const PUBLIC_PATHS = new Set(PUBLIC_ROUTES.map((route) => route.path))
const FADE_MS = 320
// If the 3D scene is not ready this soon after signing out, skip the walk out.
const LEAVE_WAIT_MS = 2500

const reducedQuery = () => window.matchMedia('(prefers-reduced-motion: reduce)')
const subscribeReduced = (onChange) => {
  const query = reducedQuery()
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/**
 * The GUC gate behind the sign-in pages, and the walk through it.
 *
 * It sits above the router's two layouts, so it outlives the sign-in page:
 * - on /login and /forgot-password it is the full-screen background (a banner
 *   on phones), and the camera looks at the gate or at the security booth;
 * - signing in (the user appears while a sign-in page is open) plays the gate
 *   opening over the app, then fades away, or, on the hub (SIGNPOST_PATH),
 *   stays behind it: the hub's background is the campus seen from inside the
 *   gate, where the walk ends;
 * - signing out (the user goes) plays the walk back out behind the sign-in page.
 * Restoring a session on page load plays nothing. With reduced motion, or
 * without WebGL, it is a still drawing and nothing plays. In Simple view
 * (context/simpleView.js) there is no gate at all: AuthLayout is a plain card.
 */
export default function CampusStage() {
  const { isAuthenticated } = useAuth()
  const { pathname } = useLocation()
  const { mood } = useCampus()
  const publicPage = PUBLIC_PATHS.has(pathname)
  const hub = isAuthenticated && pathname === SIGNPOST_PATH
  const reduced = useSyncExternalStore(subscribeReduced, () => reducedQuery().matches)
  const simple = useSimpleView()
  const [hour] = useState(cairoHour)
  const [scene, setScene] = useState('loading') // loading | ready | unavailable
  const [phase, setPhase] = useState(null) // null | 'entering' | 'leaving'
  const [fading, setFading] = useState(false)
  const animated = !reduced && !simple && scene !== 'unavailable'

  // Sign-in and sign-out are seen here, during render, so the stage is never
  // unmounted between the sign-in page and the app.
  const [seen, setSeen] = useState({ signedIn: isAuthenticated, publicPage })
  if (seen.signedIn !== isAuthenticated || seen.publicPage !== publicPage) {
    if (!seen.signedIn && isAuthenticated && seen.publicPage && animated && scene === 'ready') setPhase('entering')
    if (seen.signedIn && !isAuthenticated && animated) setPhase('leaving')
    setSeen({ signedIn: isAuthenticated, publicPage })
  }

  // Switched to Simple view while the gate played: stop it.
  if (simple && phase) setPhase(null)

  // Hidden, the 3D scene is unmounted: it has to be built again next time.
  const hidden = simple || (!publicPage && !hub && !phase)
  if (hidden && scene === 'ready') setScene('loading')

  // The sign-in layout hides its card while the gate plays.
  useEffect(() => setCampusPhase(phase ?? 'idle'), [phase])

  useEffect(() => {
    if (phase !== 'leaving' || scene === 'ready') return undefined
    const timer = setTimeout(() => setPhase(null), scene === 'unavailable' ? 0 : LEAVE_WAIT_MS)
    return () => clearTimeout(timer)
  }, [phase, scene])

  const finish = () => {
    // Walked in onto the hub: the camera is already where its background is.
    if (phase === 'leaving' || hub) {
      setPhase(null)
      return
    }
    setFading(true)
    setTimeout(() => {
      setPhase(null)
      setFading(false)
    }, FADE_MS)
  }

  if (hidden) return null
  // Over the app while the walk plays; behind the sign-in pages and the hub.
  const overlay = !publicPage && (!hub || phase)
  const view = hub ? 'inside' : pathname === '/forgot-password' ? 'booth' : 'gate'

  return (
    <div
      aria-hidden="true"
      className={cn(
        'fixed inset-0 overflow-hidden bg-graphite-900 transition-opacity',
        overlay ? 'z-[70]' : hub ? 'z-0' : 'z-0 max-md:bottom-auto max-md:h-56',
        fading && 'opacity-0',
      )}
      style={{ transitionDuration: `${FADE_MS}ms` }}
    >
      <GateIllustration hour={hour} view={view} className="absolute inset-0 size-full" />
      {animated ? (
        <Suspense fallback={null}>
          <CampusGateScene
            hour={hour}
            view={view}
            mood={mood}
            phase={phase}
            onPhaseDone={finish}
            onReady={() => setScene('ready')}
            onUnavailable={() => setScene('unavailable')}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

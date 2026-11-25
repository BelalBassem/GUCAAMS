import { useLayoutEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { sidebarFor } from '../routes/routeConfig.js'
import { cn } from '../utils/cn.js'
import { markTransition, signTransitionName } from '../utils/viewTransition.js'
import Icon from './ui/Icon.jsx'

// Each sign's turn, so the post looks hand-built; nothing moves on its own.
const TURNS = [-14, 18, -22, 12, -10, 20, -18, 14, -24, 16, -12, 22, -16, 10]
// Above this many signs they sit closer together.
const DENSE = 5

/**
 * The campus signpost: one sign for every page of the user's sidebar, in the
 * sidebar's order, alternating around the post (all on the right on phones).
 * A sign turns ember and faces the user on hover or focus. Choosing one opens
 * its page, and the sign moves into the sidebar: the sidebar's sign for the
 * same page has the same view-transition name (signTransitionName).
 *
 * Used by the hub after sign-in (pages/campus/CampusSignpostPage.jsx) and by
 * Not Found (routes/NotFound.jsx). Both are drawn without the sidebar
 * (AppShell), so no sign is on screen twice.
 *
 * onScene: the post stands on the hub's campus scene, so it is drawn to stand
 * out from it by day and by night: white signs with a shadow shape (larger
 * above phone size, where there is room), a longer mid-grey post
 * (--post-extra) and a shadow on the ground at its foot. Every sign is as
 * wide as the widest (--sign-w, measured), so the signs balance around the
 * post; on phones, where they all point right, the post moves left to keep
 * the group centred. className places the post (the hub stands it in the
 * middle of the street).
 */
export default function CampusSignpost({ onScene = false, className }) {
  const { user } = useAuth()
  const signs = sidebarFor(user.role, user).flatMap((group) => group.items)
  const navRef = useRef(null)
  const labels = signs.map((sign) => sign.label).join('|')

  // On the scene: measure the widest sign at its natural width, again once the
  // font has loaded, and give every sign that width.
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!onScene || !nav) return undefined
    let active = true
    const measure = () => {
      if (!active) return
      nav.style.removeProperty('--sign-w')
      const widths = [...nav.querySelectorAll('.signpost-arrow')].map((sign) => sign.offsetWidth)
      nav.style.setProperty('--sign-w', `${Math.max(0, ...widths)}px`)
    }
    measure()
    document.fonts?.ready.then(measure)
    return () => {
      active = false
    }
  }, [onScene, labels])

  return (
    <nav
      ref={navRef}
      aria-label="Your pages"
      data-dense={signs.length > DENSE || undefined}
      data-scene={onScene || undefined}
      className={cn(
        'signpost-post flex w-full flex-col items-center',
        onScene ? 'pb-6' : 'relative pb-2 max-sm:items-start max-sm:pl-6',
        className,
      )}
      style={{ '--n': signs.length }}
    >
      <ul
        style={{ height: 'calc((var(--n) - 1) * var(--step) + 100px + var(--post-extra, 0px))' }}
        className={cn(
          'relative mt-4 w-3.5 rounded-sm before:absolute before:-left-1.5 before:-top-3.5 before:h-3.5 before:w-6.5 before:rounded-t-sm',
          onScene ? 'bg-graphite-500 before:bg-graphite-700 max-sm:mr-(--sign-w)' : 'bg-graphite-600 before:bg-graphite-700',
        )}>
        {signs.map((sign, index) => {
          const left = index % 2 === 1
          return (
            <li
              key={sign.path}
              data-side={left ? 'left' : undefined}
              className={cn('signpost-sign absolute', left ? 'right-1.75 max-sm:left-1.75 max-sm:right-auto' : 'left-1.75')}
              style={{ '--i': index, '--turn': `${TURNS[index % TURNS.length]}deg` }}
            >
              <Link
                to={sign.path}
                viewTransition
                onClick={() => markTransition()}
                style={{ viewTransitionName: signTransitionName(sign.path) }}
                className="group relative block rounded-sm no-underline outline-offset-4 focus-visible:outline-2 focus-visible:outline-ember-500"
              >
                {/* On the scene, a shadow shape that turns with the sign. A
                    plain shape, not a CSS filter, so nothing is redrawn as it turns. */}
                {onScene ? <span aria-hidden="true" className="signpost-arrow absolute inset-0 translate-x-1 translate-y-1.5 bg-graphite-900/35" /> : null}
                <span
                  className={cn(
                    'signpost-arrow relative flex items-center gap-2.5 whitespace-nowrap font-semibold transition-colors duration-150',
                    onScene ? 'h-13 w-(--sign-w) bg-surface text-section text-ink-strong max-sm:h-11.5 max-sm:text-body' : 'h-11.5 bg-graphite-900 text-body text-side-ink',
                    'group-hover:bg-ember-600 group-hover:text-white group-focus-visible:bg-ember-600 group-focus-visible:text-white',
                    left ? 'pl-7.5 pr-4 max-sm:pl-4 max-sm:pr-7.5' : 'pl-4 pr-7.5',
                  )}
                >
                  <Icon name={sign.icon} className={cn(onScene ? 'text-ink-muted' : 'text-side-muted', 'group-hover:text-white group-focus-visible:text-white')} />
                  {sign.label}
                </span>
              </Link>
            </li>
          )
        })}
        {/* On the scene the shadow lies on the ground at the post's foot. */}
        {onScene ? <span aria-hidden="true" className="absolute -bottom-5 left-1/2 h-10 w-44 -translate-x-1/2 rounded-[50%] bg-graphite-900/55 [transform:rotateX(72deg)]" /> : null}
      </ul>
      {/* The ground is decoration; the signs are the links. */}
      {onScene ? null : <span aria-hidden="true" className="-mt-7 h-14 w-72 rounded-[50%] bg-surface-muted [transform:rotateX(72deg)] max-sm:-ml-32" />}
    </nav>
  )
}

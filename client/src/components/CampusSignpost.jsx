import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { sidebarFor } from '../routes/routeConfig.js'
import { cn } from '../utils/cn.js'
import { markTransition, signTransitionName } from '../utils/viewTransition.js'
import Icon from './ui/Icon.jsx'

// Each sign's turn; the sway offset follows the index, so no two move together.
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
 * here: the words on the "You are here" plaque ("campus", "nowhere").
 */
export default function CampusSignpost({ here }) {
  const { user } = useAuth()
  const signs = sidebarFor(user.role, user).flatMap((group) => group.items)

  return (
    <nav
      aria-label="Your pages"
      data-dense={signs.length > DENSE || undefined}
      className="signpost-post relative flex w-full flex-col items-center pb-2 [perspective:900px] max-sm:items-start max-sm:pl-6"
      style={{ '--n': signs.length }}
    >
      <ul
        style={{ height: 'calc((var(--n) - 1) * var(--step) + 150px)' }}
        className="relative mt-4 w-3.5 rounded-sm bg-graphite-600 [transform-style:preserve-3d] before:absolute before:-left-1.5 before:-top-3.5 before:h-3.5 before:w-6.5 before:rounded-t-sm before:bg-graphite-700">
        {signs.map((sign, index) => {
          const left = index % 2 === 1
          return (
            <li
              key={sign.path}
              data-side={left ? 'left' : undefined}
              className={cn('signpost-sign absolute', left ? 'right-1.75 max-sm:left-1.75 max-sm:right-auto' : 'left-1.75')}
              style={{ '--i': index, '--turn': `${TURNS[index % TURNS.length]}deg`, '--delay': `${-index * 0.9}s` }}
            >
              <Link
                to={sign.path}
                viewTransition
                onClick={() => markTransition()}
                style={{ viewTransitionName: signTransitionName(sign.path) }}
                className="group block rounded-sm no-underline outline-offset-4 focus-visible:outline-2 focus-visible:outline-ember-500"
              >
                <span
                  className={cn(
                    'signpost-arrow flex h-11.5 items-center gap-2.5 whitespace-nowrap bg-graphite-900 text-body font-semibold text-side-ink transition-colors duration-150',
                    'group-hover:bg-ember-600 group-hover:text-white group-focus-visible:bg-ember-600 group-focus-visible:text-white',
                    left ? 'pl-7.5 pr-4 max-sm:pl-4 max-sm:pr-7.5' : 'pl-4 pr-7.5',
                  )}
                >
                  <Icon name={sign.icon} className="text-side-muted group-hover:text-ember-100 group-focus-visible:text-ember-100" />
                  {sign.label}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
      {/* The plaque and the ground are decoration; the signs are the links. */}
      <span aria-hidden="true" className="relative z-10 -mt-14 whitespace-nowrap rounded-sm border border-line-strong bg-surface px-2 py-1 font-mono text-caption text-ink-strong max-sm:-ml-3">
        You are here: {here}
      </span>
      <span aria-hidden="true" className="-mt-3 h-14 w-72 rounded-[50%] bg-surface-muted [transform:rotateX(72deg)] max-sm:-ml-32" />
    </nav>
  )
}

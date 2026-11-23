import { Link, useLocation } from 'react-router-dom'
import Button from '../components/ui/Button.jsx'
import { useSimpleView } from '../context/simpleView.js'
import { useAuth } from '../hooks/useAuth.js'
import { landingPathFor } from '../utils/roles.js'
import { cn } from '../utils/cn.js'
import { ROUTES, sidebarFor } from './routeConfig.js'

// Pages every role can open, used when the sidebar offers too few signs.
const ALWAYS = ['/notifications', '/profile']
// Each sign's turn and sway offset, so the three never move together.
const SIGNS = [
  { turn: '-14deg', delay: '0s', top: 18 },
  { turn: '18deg', delay: '-1.3s', top: 82, side: 'left' },
  { turn: '-24deg', delay: '-2.6s', top: 146 },
]

const labelFor = (path) => ROUTES.find((route) => route.path === path)?.label ?? path

// The user's own pages for the signs: home first, then their sidebar in order,
// topped up with pages every role has. Every one is an enabled route this role
// can open, so no sign is a dead link.
function signsFor(user) {
  const home = landingPathFor(user.role)
  const paths = [home, ...sidebarFor(user.role, user).flatMap((group) => group.items.map((item) => item.path)), ...ALWAYS]
  return [...new Set(paths)].slice(0, 3).map((path) => ({ path, label: labelFor(path), home: path === home }))
}

// An address that matches no page, for a signed-in user: a campus signpost
// whose signs lead back to the user's own pages. In Simple view
// (context/simpleView.js) the same links are plain buttons.
export default function NotFound() {
  const { user } = useAuth()
  const { pathname } = useLocation()
  const simple = useSimpleView()
  const signs = signsFor(user)

  if (simple) {
    return (
      <section className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface px-6 py-8 md:px-10">
        <span className="break-all font-mono text-small text-ink-muted">404 · {pathname}</span>
        <h1 className="text-title font-semibold text-ink-strong">Page not found</h1>
        <p className="max-w-[60ch] text-body text-ink">
          There is no page at <code className="break-all rounded-sm bg-surface-muted px-1 font-mono text-small text-ink-strong">{pathname}</code>. The link may be old or have a typo.
        </p>
        <nav aria-label="Your pages" className="mt-2 flex flex-wrap gap-2">
          {signs.map((sign) => (
            <Button key={sign.path} to={sign.path} variant={sign.home ? 'primary' : 'secondary'}>
              {sign.label}
            </Button>
          ))}
        </nav>
      </section>
    )
  }

  return (
    <section className="grid min-h-[28rem] items-center gap-6 overflow-hidden rounded-lg border border-line bg-surface px-6 py-8 md:grid-cols-2 md:px-10">
      <div className="flex flex-col gap-3">
        <span className="break-all font-mono text-small text-ink-muted">404 · {pathname}</span>
        <h1 className="text-title font-semibold text-ink-strong">You've wandered off campus</h1>
        <p className="max-w-[46ch] text-body text-ink">
          There is no page at <code className="break-all rounded-sm bg-surface-muted px-1 font-mono text-small text-ink-strong">{pathname}</code>. The link may be old or have a typo. The signs point to your pages.
        </p>
      </div>

      <nav aria-label="Your pages" className="relative grid h-80 place-items-end justify-center [perspective:900px]">
        {/* The ground and the post are decoration; the signs are the links. */}
        <span aria-hidden="true" className="absolute inset-x-0 bottom-4 mx-auto h-16 w-72 rounded-[50%] bg-surface-muted [transform:rotateX(72deg)]" />
        <ul className="relative mb-10 h-72 w-3.5 rounded-sm bg-graphite-600 [transform-style:preserve-3d] before:absolute before:-left-1.5 before:-top-3.5 before:h-3.5 before:w-6.5 before:rounded-t-sm before:bg-graphite-700">
          {signs.map((sign, index) => {
            const { turn, delay, top, side } = SIGNS[index]
            return (
              <li
                key={sign.path}
                data-side={side}
                className={cn('signpost-sign absolute', side === 'left' ? 'right-1.75' : 'left-1.75')}
                style={{ top, '--turn': turn, '--delay': delay }}
              >
                <Link
                  to={sign.path}
                  className={cn(
                    'signpost-arrow flex h-11.5 items-center gap-2.5 whitespace-nowrap text-body font-semibold no-underline shadow-md transition-colors duration-150',
                    side === 'left' ? 'pl-7.5 pr-4' : 'pl-4 pr-7.5',
                    sign.home ? 'bg-ember-600 text-white hover:bg-ember-700' : 'bg-graphite-900 text-side-ink hover:bg-graphite-700',
                  )}
                >
                  {sign.label}
                  <span className={cn('hidden font-mono text-caption font-medium sm:inline', sign.home ? 'text-ember-100' : 'text-side-muted')}>{sign.path}</span>
                </Link>
              </li>
            )
          })}
        </ul>
        <span aria-hidden="true" className="absolute bottom-21 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-sm border border-line-strong bg-surface px-2 py-1 font-mono text-caption text-ink-strong">
          You are here: nowhere
        </span>
      </nav>
    </section>
  )
}

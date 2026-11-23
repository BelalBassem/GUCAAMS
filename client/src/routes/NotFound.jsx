import { useLocation } from 'react-router-dom'
import CampusSignpost from '../components/CampusSignpost.jsx'
import Button from '../components/ui/Button.jsx'
import { useSimpleView } from '../context/simpleView.js'
import { useAuth } from '../hooks/useAuth.js'
import { landingPathFor } from '../utils/roles.js'
import { ROUTES, sidebarFor } from './routeConfig.js'

// Pages every role can open, used when the sidebar offers too few signs.
const ALWAYS = ['/notifications', '/profile']

const labelFor = (path) => ROUTES.find((route) => route.path === path)?.label ?? path

// Simple view's buttons: home first, then the sidebar in order, topped up with
// pages every role has. Every one is an enabled route this role can open.
function signsFor(user) {
  const home = landingPathFor(user.role)
  const paths = [home, ...sidebarFor(user.role, user).flatMap((group) => group.items.map((item) => item.path)), ...ALWAYS]
  return [...new Set(paths)].slice(0, 3).map((path) => ({ path, label: labelFor(path), home: path === home }))
}

// An address that matches no page, for a signed-in user: the campus signpost
// (every page of the user's sidebar), drawn without the sidebar (AppShell). In
// Simple view (context/simpleView.js) it is a plain message with three buttons
// and the usual sidebar.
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
    <section className="grid items-center gap-8 overflow-hidden rounded-lg border border-line bg-surface px-6 py-8 md:px-10 lg:min-h-[32rem] lg:flex-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="flex flex-col gap-3">
        <span className="break-all font-mono text-small text-ink-muted">404 · {pathname}</span>
        <h1 className="text-title font-semibold text-ink-strong">You've wandered off campus</h1>
        <p className="max-w-[46ch] text-body text-ink">
          There is no page at <code className="break-all rounded-sm bg-surface-muted px-1 font-mono text-small text-ink-strong">{pathname}</code>. The link may be old or have a typo. The signs point to your pages.
        </p>
      </div>
      <CampusSignpost here="nowhere" />
    </section>
  )
}

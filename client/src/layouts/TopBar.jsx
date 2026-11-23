import { Suspense, lazy } from 'react'
import { Link } from 'react-router-dom'
import SimpleViewToggle from '../components/SimpleViewToggle.jsx'
import SlowNetworkNotice from '../components/SlowNetworkNotice.jsx'
import Avatar from '../components/ui/Avatar.jsx'
import Button from '../components/ui/Button.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { ROLE_LABELS } from '../utils/roles.js'

// Shown until account/UserMenu.jsx (requirement 3, Loay) exports a component.
function FallbackUserMenu() {
  const { user, logout } = useAuth()
  return (
    <div className="flex items-center gap-2">
      <Link to="/profile" className="flex items-center gap-2.5 rounded-lg py-1 pl-1 pr-2 no-underline hover:bg-surface-muted">
        <Avatar name={user.fullName} dark />
        <span className="flex flex-col">
          <span className="whitespace-nowrap text-small leading-4 font-medium text-ink-strong">{user.fullName}</span>
          <span className="text-caption text-ink-muted">{ROLE_LABELS[user.role]}</span>
        </span>
      </Link>
      <Button variant="ghost" size="sm" icon="logout" onClick={logout}>
        Log out
      </Button>
    </div>
  )
}

// The bell (requirement 5) and the user menu (requirement 3) are Loay's
// components. They are loaded from his files; until those files export a
// component the fallbacks above are used, so the shell always works.
const NotificationBell = lazy(() => import('../pages/account/NotificationBell.jsx').then((m) => ({ default: m.default ?? (() => null) })))
const UserMenu = lazy(() => import('../pages/account/UserMenu.jsx').then((m) => ({ default: m.default ?? FallbackUserMenu })))

// The role is shown once, under the name in the user menu. The Simple view
// switch (context/simpleView.js) sits before the bell, for every role.
// onMenu opens the navigation drawer below the lg breakpoint (AppShell).
export default function TopBar({ onMenu }) {
  return (
    <header className="no-print relative z-40 flex h-topbar shrink-0 items-center justify-between gap-4 border-b border-line bg-surface px-4 sm:px-7">
      <div className="flex min-w-0 items-center gap-3">
        <Button variant="ghost" iconOnly icon="menu" aria-label="Open menu" className="lg:hidden" onClick={onMenu} />
        <SlowNetworkNotice />
      </div>
      <div className="relative flex items-center gap-1.5">
        <SimpleViewToggle className="mr-1.5" />
        <Suspense fallback={null}>
          <NotificationBell />
        </Suspense>
        <span aria-hidden="true" className="mx-1.5 h-6 w-px bg-line" />
        <Suspense fallback={<FallbackUserMenu />}>
          <UserMenu />
        </Suspense>
      </div>
    </header>
  )
}

import { Suspense, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useMatches } from 'react-router-dom'
import LoadingSection from '../components/LoadingSection.jsx'
import Skeleton from '../components/ui/Skeleton.jsx'
import { useSimpleView } from '../context/simpleView.js'
import { SIGNPOST_PATH } from '../routes/routeConfig.js'
import { cn } from '../utils/cn.js'
import Sidebar from './Sidebar.jsx'
import TopBar from './TopBar.jsx'

// While a page's code downloads: its header and body as skeletons. Shown only
// when the download is slow (LoadingSection).
function PageLoading() {
  return (
    <div className="after-delay flex flex-col gap-5">
      <div aria-hidden="true" className="flex flex-col gap-2.5">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-6 w-64" />
      </div>
      <LoadingSection shape="timetable" label="Loading page…" />
    </div>
  )
}

// The sidebar as a slide-in drawer below the lg breakpoint. A native modal
// <dialog> traps focus, closes on Esc and draws the shared backdrop scrim.
// It also closes when the scrim or any navigation link is clicked.
function NavDrawer({ open, onDismiss }) {
  const ref = useRef(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  // Widening the window past lg hides the drawer, so close it rather than leave
  // the page inert behind an invisible modal.
  useEffect(() => {
    if (!open) return undefined
    const wide = window.matchMedia('(min-width: 64rem)')
    const onChange = () => {
      if (wide.matches) onDismiss()
    }
    wide.addEventListener('change', onChange)
    return () => wide.removeEventListener('change', onChange)
  }, [open, onDismiss])

  return (
    <dialog
      ref={ref}
      aria-label="Main navigation"
      className="no-print m-0 h-full max-h-none w-sidebar border-0 bg-graphite-900 p-0 animate-drawer lg:hidden"
      onCancel={(event) => {
        event.preventDefault()
        onDismiss()
      }}
      onClose={onDismiss}
      onClick={(event) => {
        if (event.target === ref.current || event.target.closest('a')) onDismiss()
      }}
    >
      <Sidebar />
    </dialog>
  )
}

// Frame of every signed-in page: sidebar by role, top bar, then the page,
// which starts with its own <PageHeader>. The campus signpost pages (the hub
// and Not Found, `handle.signpost` in the router) have no sidebar outside
// Simple view: their signs move into it when one is chosen. Behind the hub
// is the campus scene (layouts/campus/CampusStage.jsx), so the shell is
// see-through there and sits above it.
export default function AppShell() {
  const [navOpen, setNavOpen] = useState(false)
  const simple = useSimpleView()
  const signpost = useMatches().some((match) => match.handle?.signpost)
  const hub = useLocation().pathname === SIGNPOST_PATH && !simple
  return (
    <div className={cn('flex min-h-screen flex-col lg:flex-row print:bg-white', hub ? 'relative z-10' : 'bg-canvas')}>
      {signpost && !simple ? null : (
        // The dark column runs the full height of the page; the menu inside it
        // stays in view while the page scrolls.
        <aside className="no-print hidden shrink-0 bg-graphite-900 lg:block lg:w-sidebar">
          <div className="lg:sticky lg:top-0 lg:h-screen">
            <Sidebar />
          </div>
        </aside>
      )}
      <NavDrawer open={navOpen} onDismiss={() => setNavOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onMenu={() => setNavOpen(true)} />
        <main className="vt-page flex min-w-0 flex-1 flex-col gap-5 px-4 pt-6 pb-10 sm:px-7 print:p-0">
          <Suspense fallback={<PageLoading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}

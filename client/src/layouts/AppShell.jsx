import { Suspense } from 'react'
import { Outlet } from 'react-router-dom'
import Skeleton from '../components/ui/Skeleton.jsx'
import Sidebar from './Sidebar.jsx'
import TopBar from './TopBar.jsx'

function PageLoading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading page">
      <div className="flex flex-col gap-2.5">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-6 w-64" />
      </div>
      <Skeleton className="h-64 w-full rounded-lg" />
    </div>
  )
}

// Frame of every signed-in page: sidebar by role, top bar, then the page,
// which starts with its own <PageHeader>.
export default function AppShell() {
  return (
    <div className="flex min-h-screen flex-col bg-canvas lg:flex-row print:bg-white">
      <aside className="no-print shrink-0 lg:sticky lg:top-0 lg:h-screen lg:w-sidebar">
        <Sidebar />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="flex min-w-0 flex-1 flex-col gap-5 px-7 pt-6 pb-10 print:p-0">
          <Suspense fallback={<PageLoading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  )
}

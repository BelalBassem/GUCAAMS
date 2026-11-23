import { Suspense } from 'react'
import { Outlet } from 'react-router-dom'
import SimpleViewToggle from '../components/SimpleViewToggle.jsx'
import Spinner from '../components/ui/Spinner.jsx'
import { useCampus } from '../context/campusTransition.js'
import { useSimpleView } from '../context/simpleView.js'
import { cn } from '../utils/cn.js'
import BrandMark from './BrandMark.jsx'

// Frame of the signed-out pages (Login, Reset password). The GUC gate fills the
// screen behind them (layouts/campus/CampusStage.jsx, drawn above the router),
// and the page's form sits on a visitor pass on the right. On phones the gate is
// a banner above the form. While the gate plays (signing in or out), the pass
// steps aside. In Simple view (context/simpleView.js) there is no gate: the
// form is a plain card in the middle of the page.
export default function AuthLayout() {
  const { phase } = useCampus()
  const simple = useSimpleView()
  const away = phase !== 'idle'

  if (simple) return <PlainAuthLayout />

  return (
    <div className="relative z-10 flex min-h-screen flex-col md:flex-row md:items-center md:justify-end md:px-10 md:py-10 lg:px-16">
      <SimpleViewToggle className="absolute right-5 top-5 z-10 md:right-8 md:top-8" />
      <header className="flex h-56 shrink-0 items-start p-5 md:absolute md:left-8 md:top-8 md:h-auto md:p-0">
        <div className="flex items-center gap-2.5 rounded-lg bg-graphite-900/85 p-2 shadow-md sm:pr-3.5">
          <BrandMark />
          {/* On phones only the mark, so the banner's crest stays visible. */}
          <div className="hidden flex-col sm:flex">
            <span className="text-body leading-4.5 font-semibold tracking-tight text-white">GUC Schedules</span>
            <span className="text-overline leading-3.5 text-side-muted">German University in Cairo</span>
          </div>
        </div>
      </header>

      <section
        aria-label="Visitor pass"
        className={cn(
          'flex flex-1 flex-col bg-surface transition-[opacity,translate] duration-200 ease-out',
          'md:w-[440px] md:flex-none md:overflow-hidden md:rounded-xl md:shadow-[0_18px_40px_rgb(0_0_0/0.35)]',
          away && 'pointer-events-none translate-x-6 opacity-0',
        )}
      >
        <div aria-hidden="true" className="flex items-center justify-between bg-graphite-900 px-5 py-2.5 font-mono text-overline font-medium tracking-wide text-side-ink">
          <span>GUC · VISITOR PASS</span>
          <span className="size-3 rounded-full bg-canvas" />
        </div>
        <main className="flex flex-1 justify-center px-6 py-8 md:px-9 md:py-9">
          <Suspense fallback={<Spinner size={20} label="Loading page" />}>
            <Outlet />
          </Suspense>
        </main>
      </section>
    </div>
  )
}

function PlainAuthLayout() {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center gap-6 bg-canvas px-4 py-16">
      <SimpleViewToggle className="absolute right-5 top-5 md:right-8 md:top-8" />
      <header className="flex items-center gap-2.5">
        <BrandMark light />
        <div className="flex flex-col">
          <span className="text-body leading-4.5 font-semibold tracking-tight text-ink-strong">GUC Schedules</span>
          <span className="text-overline leading-3.5 text-ink-muted">German University in Cairo</span>
        </div>
      </header>
      <main className="flex w-full max-w-[440px] justify-center rounded-xl border border-line bg-surface px-6 py-8 shadow-sm md:px-9 md:py-9">
        <Suspense fallback={<Spinner size={20} label="Loading page" />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  )
}

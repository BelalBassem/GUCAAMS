import { Suspense } from 'react'
import { Outlet } from 'react-router-dom'
import Spinner from '../components/ui/Spinner.jsx'
import BrandMark from './BrandMark.jsx'

const BLOCKS = ['bg-ember-600', 'bg-graphite-700', '', 'bg-graphite-800', 'bg-tut-ink', '', 'bg-tut-ink', 'bg-ember-600', 'bg-graphite-700', 'bg-graphite-800', '', 'bg-lab-ink', '', 'bg-graphite-700', 'bg-ember-600', 'bg-graphite-800', 'bg-lab-ink', 'bg-tut-ink']

// Frame of the signed-out pages (Login, Reset password): brand panel on the
// left, the page's form on the right.
export default function AuthLayout() {
  return (
    <div className="flex min-h-screen flex-wrap bg-surface">
      <section className="flex min-w-80 flex-1 basis-[520px] flex-col justify-between gap-10 bg-graphite-900 px-14 py-12 text-side-ink">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <div className="flex flex-col">
            <span className="text-body leading-4.5 font-semibold tracking-tight text-white">GUC Schedules</span>
            <span className="text-overline leading-3.5 text-side-muted">German University in Cairo</span>
          </div>
        </div>
        <div className="flex flex-col gap-6">
          <p className="max-w-[520px] text-[44px] leading-[50px] font-semibold tracking-[-0.03em] text-white">Your week, your courses, your advisor. One place.</p>
          <p className="max-w-[460px] text-[16px] leading-6 text-side-muted">Schedule management for students, advisors, coordinators and administrators.</p>
        </div>
        <div aria-hidden="true" className="grid max-w-[560px] auto-rows-[44px] grid-cols-6 gap-1.5">
          {BLOCKS.map((block, index) => (
            <span key={index} className={`rounded-md ${block || 'border border-dashed border-graphite-600'}`} />
          ))}
        </div>
      </section>
      <main className="flex min-w-80 flex-1 basis-[520px] items-center justify-center px-8 py-12">
        <Suspense fallback={<Spinner size={20} label="Loading page" />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  )
}

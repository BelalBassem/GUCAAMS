import { Suspense } from 'react'
import { Outlet } from 'react-router-dom'
import WeeklyTimetable from '../components/WeeklyTimetable.jsx'
import Spinner from '../components/ui/Spinner.jsx'
import { SESSION_TYPES, SLOTS } from '../utils/timetable.js'
import BrandMark from './BrandMark.jsx'

const { LECTURE, TUTORIAL, LAB } = SESSION_TYPES

// An illustration of what the product shows: a real-looking week, not data.
// Two morning slots keep it short enough to sit fully inside the panel.
const SAMPLE_WEEK = [
  { id: 's1', day: 'SAT', slot: 1, code: 'CSEN 701', name: 'Embedded Systems', type: LECTURE, group: 'L1', room: 'H13' },
  { id: 's2', day: 'SAT', slot: 2, code: 'CSEN 701', name: 'Embedded Systems', type: TUTORIAL, group: 'T7', room: 'C7.201' },
  { id: 's3', day: 'SUN', slot: 1, code: 'CSEN 702', name: 'Microprocessors', type: LAB, group: 'T7', room: 'C6.105' },
  { id: 's4', day: 'MON', slot: 2, code: 'CSEN 703', name: 'Algorithms', type: LECTURE, group: 'L1', room: 'H18' },
  { id: 's5', day: 'THU', slot: 1, code: 'DMET 502', name: 'Graphics', type: TUTORIAL, group: 'T7', room: 'C3.110' },
]

// Frame of the signed-out pages (Login, Reset password): product panel on the
// left, the page's form on the right.
export default function AuthLayout() {
  return (
    <div className="flex min-h-screen flex-wrap bg-surface">
      <section className="flex min-w-80 flex-1 basis-[520px] flex-col justify-between gap-10 bg-graphite-900 px-8 py-10 text-side-ink md:px-14 md:py-12">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <div className="flex flex-col">
            <span className="text-body leading-4.5 font-semibold tracking-tight text-white">GUC Schedules</span>
            <span className="text-overline leading-3.5 text-side-muted">German University in Cairo</span>
          </div>
        </div>
        <div className="flex flex-col gap-2">
          {/* Not a heading: the form's "Sign in" is the page's h1. */}
          <p className="max-w-[520px] text-title font-semibold text-white">Weekly schedules, advising and requests for MET students</p>
          <p className="max-w-[460px] text-body text-side-muted">Used by students, advisors, coordinators and administrators.</p>
        </div>
        {/* inert: an illustration only, kept out of the tab order and screen readers. */}
        <div aria-hidden="true" inert className="hidden md:block">
          <WeeklyTimetable sessions={SAMPLE_WEEK} density="compact" slots={SLOTS.slice(0, 2)} showLegend={false} daysOff={['TUE', 'WED']} />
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

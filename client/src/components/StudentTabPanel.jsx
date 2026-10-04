import { Suspense } from 'react'
import { lazyPage } from '../routes/lazyPage.jsx'
import { STUDENT_TABS } from '../routes/studentTabs.js'
import EmptyState from './EmptyState.jsx'
import Skeleton from './ui/Skeleton.jsx'

// One lazily loaded component per tab, created once.
const TAB_COMPONENTS = Object.fromEntries(
  STUDENT_TABS.map((tab) => [tab.key, lazyPage(tab.load, { title: `${tab.label} tab`, owner: tab.owner, reqs: tab.reqs, kind: 'tab' })]),
)

/**
 * Renders the content of one tab of the student detail hub.
 * Used by the hub page: <StudentTabPanel tab={tab} student={student} />
 * Every tab component receives the `student` it is about.
 */
export default function StudentTabPanel({ tab, student }) {
  const Tab = TAB_COMPONENTS[tab]

  if (!Tab) return <EmptyState icon="alert" title="This tab doesn't exist" description="Choose a tab above." />

  return (
    <Suspense
      fallback={
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-40 w-full rounded-lg" />
        </div>
      }
    >
      <Tab student={student} />
    </Suspense>
  )
}

import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import CampusSignpost from '../../components/CampusSignpost.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { cairoHour } from '../../layouts/campus/campusTime.js'
import { ROLE_LABELS, landingPathFor } from '../../utils/roles.js'

const greeting = (hour) => (hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening')

// The campus signpost after the gate (SIGNPOST_PATH): the user's pages as
// signs. Choosing one opens it and the signs move into the sidebar. Drawn
// without the sidebar (AppShell). In Simple view there is no hub: the user's
// landing page opens instead.
export default function CampusSignpostPage() {
  const { user } = useAuth()
  const simple = useSimpleView()
  const [hour] = useState(cairoHour)
  if (simple) return <Navigate to={landingPathFor(user.role)} replace />
  const firstName = user.fullName?.split(' ')[0]

  return (
    <section className="grid items-center gap-8 overflow-hidden rounded-lg border border-line bg-surface px-6 py-8 md:px-10 lg:min-h-[32rem] lg:flex-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="flex flex-col gap-3">
        <span className="font-mono text-small text-ink-muted">
          {greeting(hour)} · {ROLE_LABELS[user.role]}
        </span>
        <h1 className="text-title font-semibold text-ink-strong">Where to{firstName ? `, ${firstName}` : ''}?</h1>
        <p className="max-w-[46ch] text-body text-ink">Each sign is one of your pages. Choose one and the signs move to the side, so you can switch pages from there.</p>
        <p className="max-w-[46ch] text-small text-ink-muted">To skip this page after signing in, turn on Simple view in the top bar.</p>
      </div>
      <CampusSignpost here="campus" />
    </section>
  )
}

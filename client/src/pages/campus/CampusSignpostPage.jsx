import { Navigate } from 'react-router-dom'
import CampusSignpost from '../../components/CampusSignpost.jsx'
import { useSimpleView } from '../../context/simpleView.js'
import { useAuth } from '../../hooks/useAuth.js'
import { landingPathFor } from '../../utils/roles.js'

// The campus signpost after the gate (SIGNPOST_PATH): the user's pages as
// signs. Choosing one opens it and the signs move into the sidebar. Drawn
// without the sidebar (AppShell). Its background is the campus seen from
// inside the gate (layouts/campus/CampusStage.jsx), with the greeting in a box
// and the post standing on the campus. In Simple view there is no hub: the
// user's landing page opens instead.
export default function CampusSignpostPage() {
  const { user } = useAuth()
  const simple = useSimpleView()
  if (simple) return <Navigate to={landingPathFor(user.role)} replace />
  const firstName = user.fullName?.split(' ')[0]

  return (
    <section className="grid items-center gap-8 lg:min-h-[32rem] lg:flex-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="flex flex-col gap-3 rounded-lg border border-line bg-surface p-6 shadow-md md:p-8">
        <h1 className="text-title font-semibold text-ink-strong">Where to{firstName ? `, ${firstName}` : ''}?</h1>
        <p className="max-w-[46ch] text-body text-ink">Each sign is one of your pages. Choose one and the signs move to the side, so you can switch pages from there.</p>
        <p className="max-w-[46ch] text-small text-ink-muted">To skip this page after signing in, turn on Simple view in the top bar.</p>
      </div>
      <CampusSignpost onScene />
    </section>
  )
}

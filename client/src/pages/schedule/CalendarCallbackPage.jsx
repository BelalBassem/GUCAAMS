import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Spinner from '../../components/ui/Spinner.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { CALENDAR_ERRORS, calendarStatusKey, completeGoogleCallback, syncCalendar } from '../../services/calendarService.js'
import { plural } from '../../utils/formatters.js'

const BREADCRUMBS = [{ label: 'Schedule' }, { label: 'My Schedule', to: '/schedule' }, { label: 'Google Calendar' }]

// Why connecting failed, in the student's terms.
const CONNECT_REFUSALS = {
  [CALENDAR_ERRORS.ACCESS_DENIED]: {
    title: "Google didn't allow access to your calendar",
    description: 'To sync, connect again and tick the permission to manage your calendar events on Google’s page.',
  },
  [CALENDAR_ERRORS.INVALID_STATE]: {
    title: 'This sign-in link has expired',
    description: 'Links from Google work for 10 minutes and only for the student who started connecting. Start again from My Schedule.',
  },
  [CALENDAR_ERRORS.INVALID_CODE]: {
    title: "Google's answer could not be used",
    description: 'It may already have been used or have expired. Start connecting again from My Schedule.',
  },
}

// Google's one-time code must reach the server once, even when React runs the
// effect twice (development StrictMode): every mount shares one attempt per code.
const attempts = new Map()

async function connectAndSync({ code, state }, onConnected) {
  const status = await completeGoogleCallback({ code, state })
  onConnected(status)
  try {
    return { connected: status, synced: await syncCalendar() }
  } catch (syncError) {
    return { connected: status, syncError }
  }
}

// Req 116: the page Google returns to (GOOGLE_REDIRECT_URI). Connects with the
// code, syncs the processed schedule, then returns to My Schedule.
export default function CalendarCallbackPage() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const client = useQueryClient()
  const { user } = useAuth()
  const code = params.get('code')
  const state = params.get('state')
  // Google sends ?error=access_denied when the student cancels on its page.
  const declined = Boolean(params.get('error')) || !code
  const [failure, setFailure] = useState(null)

  useEffect(() => {
    if (declined || !state) return undefined
    let current = true
    const key = calendarStatusKey(user.id)
    if (!attempts.has(code)) {
      attempts.set(code, connectAndSync({ code, state }, (status) => client.setQueryData(key, status)))
    }
    attempts.get(code).then(
      ({ synced, syncError }) => {
        if (!current) return
        client.invalidateQueries({ queryKey: key })
        if (synced) {
          toast.success('Google Calendar connected', { description: `${plural(synced.eventsCreated, 'weekly event')} for ${synced.term ?? 'this term'} are in your calendar.` })
        } else {
          toast.error('Connected, but the sync failed', { description: `${syncError.message} Use Sync now on My Schedule to try again.` })
        }
        navigate('/schedule', { replace: true })
      },
      (error) => {
        if (current) setFailure(error)
      },
    )
    return () => {
      current = false
    }
  }, [code, state, declined, user.id, client, navigate, toast])

  const refusal = declined
    ? CONNECT_REFUSALS[CALENDAR_ERRORS.ACCESS_DENIED]
    : !state
      ? CONNECT_REFUSALS[CALENDAR_ERRORS.INVALID_STATE]
      : failure
        ? CONNECT_REFUSALS[failure.code] ?? { title: "Couldn't connect your Google Calendar", description: failure.message }
        : null

  return (
    <div className="flex flex-col gap-5">
      <PageHeader breadcrumbs={BREADCRUMBS} title="Google Calendar" />
      <Card>
        {refusal ? (
          <EmptyState
            icon="calendar"
            tone="danger"
            title={refusal.title}
            description={refusal.description}
            action={<Button to="/schedule" variant="primary">Back to My Schedule</Button>}
          />
        ) : (
          <div className="flex flex-col items-center gap-3 px-6 py-12 text-center" role="status" aria-live="polite">
            <Spinner size={24} label="Connecting" />
            <p className="text-body font-medium text-ink-strong">Connecting your Google Calendar and adding your classes…</p>
            <p className="text-small text-ink-muted">This takes a few seconds. You'll return to My Schedule when it's done.</p>
          </div>
        )}
      </Card>
    </div>
  )
}

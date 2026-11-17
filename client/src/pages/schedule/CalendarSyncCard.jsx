import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import ErrorState from '../../components/ErrorState.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { CALENDAR_ERRORS, calendarStatusKey, disconnectCalendar, getCalendarStatus, getGoogleAuthUrl, syncCalendar } from '../../services/calendarService.js'
import { formatDateTime, plural } from '../../utils/formatters.js'

// What a refused sync means for the student, and whether the status changed.
const SYNC_REFUSALS = {
  [CALENDAR_ERRORS.NOT_CONNECTED]: 'Google no longer allows access to your calendar. Connect it again to sync.',
  [CALENDAR_ERRORS.SYNC_IN_PROGRESS]: 'Your calendar is already being synced. Check it again in a minute.',
  [CALENDAR_ERRORS.SCHEDULE_NOT_PROCESSED]: 'Your schedule is no longer processed, so it cannot be synced right now.',
}

function Fact({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-small text-ink-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right text-small font-medium text-ink-strong">{children}</dd>
    </div>
  )
}

// Req 116: connect Google Calendar (OAuth on Google's own page), sync the
// processed schedule as weekly events, sync again, disconnect.
export default function CalendarSyncCard() {
  const { user } = useAuth()
  const toast = useToast()
  const client = useQueryClient()
  const key = calendarStatusKey(user.id)
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false)
  const status = useQuery({ queryKey: key, queryFn: getCalendarStatus })

  const connect = useMutation({
    mutationFn: getGoogleAuthUrl,
    // Leaves the app for Google's consent page; it comes back to /calendar/callback.
    onSuccess: (url) => window.location.assign(url),
    onError: (error) => {
      toast.error("Couldn't start connecting to Google", { description: error.message })
      client.invalidateQueries({ queryKey: key })
    },
  })

  const sync = useMutation({
    mutationFn: syncCalendar,
    onSuccess: (result) => {
      toast.success('Calendar synced', { description: `${plural(result.eventsCreated, 'weekly event')} for ${result.term ?? 'this term'} are in your Google Calendar.` })
    },
    onError: (error) => {
      const known = SYNC_REFUSALS[error.code]
      if (error.code === CALENDAR_ERRORS.SYNC_IN_PROGRESS) toast.info('Sync already running', { description: known })
      else toast.error("Couldn't sync your calendar", { description: known ?? error.message })
    },
    onSettled: () => client.invalidateQueries({ queryKey: key }),
  })

  const disconnect = useMutation({
    mutationFn: disconnectCalendar,
    onSuccess: (next) => {
      client.setQueryData(key, next)
      setConfirmingDisconnect(false)
      toast.success('Google Calendar disconnected', { description: 'Events already added stay in your calendar until you delete them there.' })
    },
  })

  if (status.isPending) {
    return (
      <div aria-busy="true" aria-label="Loading calendar sync">
        <Skeleton className="h-44 w-full rounded-lg" />
      </div>
    )
  }
  if (status.error) {
    return (
      <Card>
        <ErrorState compact title="Couldn't load calendar sync" error={status.error} onRetry={status.refetch} />
      </Card>
    )
  }

  const { connected, accountEmail, lastSyncedAt, eventsCreated, available, unavailableReason } = status.data
  const lockedReason = available ? undefined : unavailableReason ?? 'Calendar sync is not available right now'
  const busy = sync.isPending || connect.isPending

  return (
    <Card>
      <Card.Header title="Google Calendar" />
      <Card.Body dense className="flex flex-col gap-3">
        {connected ? (
          <dl className="divide-y divide-line">
            <Fact label="Account">{accountEmail ?? 'Google account'}</Fact>
            <Fact label="Last synced">{lastSyncedAt ? formatDateTime(lastSyncedAt) : 'Not yet'}</Fact>
            {lastSyncedAt ? <Fact label="Events">{plural(eventsCreated, 'weekly event')}</Fact> : null}
          </dl>
        ) : (
          <p className="text-small text-ink-muted">
            Add every class to your Google Calendar as a weekly event until teaching ends, in Cairo time, with the room and instructor. You sign in on Google's page; this site never sees your Google password.
          </p>
        )}
        {lockedReason ? <p className="text-small text-ink-muted">{/[.!?]$/.test(lockedReason) ? lockedReason : `${lockedReason}.`}</p> : null}
        {connected && lastSyncedAt && available ? (
          <p className="text-caption text-ink-muted">Sync again after your schedule changes. It replaces the events from the last sync.</p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {connected ? (
            <>
              <Button
                size="sm"
                variant={lastSyncedAt ? 'secondary' : 'primary'}
                icon="refresh"
                loading={sync.isPending}
                disabledReason={lockedReason ?? (connect.isPending ? 'Connecting to Google' : undefined)}
                onClick={() => sync.mutate()}
              >
                {lastSyncedAt ? 'Sync again' : 'Sync now'}
              </Button>
              <Button size="sm" variant="ghost" disabledReason={busy ? 'Wait for the sync to finish' : undefined} onClick={() => { disconnect.reset(); setConfirmingDisconnect(true) }}>
                Disconnect
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" icon="calendar" loading={connect.isPending} disabledReason={lockedReason} onClick={() => connect.mutate()}>
              Connect Google Calendar
            </Button>
          )}
        </div>
      </Card.Body>
      <ConfirmDialog
        open={confirmingDisconnect}
        onCancel={() => setConfirmingDisconnect(false)}
        onConfirm={() => disconnect.mutate()}
        title="Disconnect Google Calendar?"
        description={`This app loses access to ${accountEmail ?? 'your Google account'} and stops syncing. Events already added stay in your calendar until you delete them there.`}
        confirmLabel="Disconnect"
        icon="power"
        loading={disconnect.isPending}
        error={disconnect.error?.message}
      />
    </Card>
  )
}

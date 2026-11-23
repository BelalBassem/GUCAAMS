import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useOpenSwapRequests } from '../../hooks/useOpenSwapRequests.js'
import { useToast } from '../../hooks/useToast.js'
import { SWAP_STALE_CODES, SWAP_WINDOW_CODES, completeSwapRequest, pairKey, pairLabel } from '../../services/swapRequestService.js'
import { cn } from '../../utils/cn.js'
import { countDifferentSessions, weekSummary } from '../../utils/timetable.js'

const daysOffText = (week) => (week.daysOff.length ? `${week.daysOff.length > 1 ? 'Days off' : 'Day off'} ${week.daysOff.join(', ')}` : 'No day off')
// A refusal that means the request was taken, withdrawn or no longer fits.
const isGone = (error) => error?.status === 404 || SWAP_STALE_CODES.includes(error?.code)

function RequestOption({ request, mine, ownPair, selected, onSelect }) {
  const week = weekSummary(request.sessions)
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-surface p-4 text-left shadow-xs transition-colors duration-150 ease-out',
        selected ? 'border-ember-600 bg-ember-50' : 'border-line hover:border-line-control',
      )}
      onClick={onSelect}
    >
      <span className="flex items-center justify-between gap-3">
        <span className="text-section font-semibold text-ink-strong">{pairLabel(request.requesterPair)}</span>
        <span aria-hidden="true" className={cn('grid size-4 place-items-center rounded-full border bg-surface', selected ? 'border-ember-600' : 'border-line-control')}>
          {selected ? <span className="size-2 rounded-full bg-ember-600" /> : null}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5 text-small text-ink-muted">
        Wants
        {request.desiredPairs.map((pair) => (
          <Badge key={pairKey(pair)} dot={false} tone={ownPair && pairKey(pair) === pairKey(ownPair) ? 'review' : 'neutral'} className="font-mono">
            G{pair.groupNumber} · T{pair.tutorialNumber}
          </Badge>
        ))}
      </span>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
        <Detail label={week.daysOff.length > 1 ? 'Days off' : 'Day off'}>{week.daysOff.join(', ') || 'None'}</Detail>
        <Detail label="Earliest start" mono>
          {week.earliestStart}
        </Detail>
        <Detail label="Latest finish" mono>
          {week.latestFinish}
        </Detail>
        <Detail label="Sessions that differ" mono>
          {countDifferentSessions(request.sessions, mine)} of {request.sessions.length}
        </Detail>
      </dl>
    </button>
  )
}

function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading open swap requests">
      <Skeleton className="h-12 w-full rounded-md" />
      <div className="grid gap-5 md:grid-cols-2">
        <Skeleton className="h-32 w-full rounded-lg" />
        <Skeleton className="h-32 w-full rounded-lg" />
      </div>
    </div>
  )
}

/**
 * Other students' Open swap requests that want the student's exact place
 * (req 36), and taking one (req 37). Anonymous: only the requester's group,
 * tutorial and timetable are shown.
 *
 * schedule:        the student's own schedule (useMySchedule), for comparing
 * hasOpenRequest:  the student has an Open request of their own; taking a swap closes it
 */
export default function OpenSwapRequestsTab({ schedule, hasOpenRequest }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const toast = useToast()
  const open = useOpenSwapRequests()
  const [selectedId, setSelectedId] = useState(null)
  const [confirming, setConfirming] = useState(false)

  const requests = open.data?.requests ?? []
  const selected = requests.find((request) => request.id === selectedId) ?? requests[0]
  const ownPair = open.data?.currentPair ?? null

  const complete = useMutation({
    mutationFn: () => completeSwapRequest(selected.id),
    onSuccess: (result) => {
      setConfirming(false)
      setSelectedId(null)
      queryClient.invalidateQueries({ queryKey: ['swap-requests'] })
      queryClient.invalidateQueries({ queryKey: ['schedule'] })
      toast.success(`You're now in ${pairLabel(result.to)}`, {
        description: result.closedOwnRequest ? 'Your own open swap request was closed because your schedule changed.' : 'Your whole schedule moved with you.',
        action: { label: 'View my schedule', onClick: () => navigate('/schedule') },
      })
    },
    onError: (error) => {
      if (!isGone(error)) return
      setConfirming(false)
      complete.reset()
      queryClient.invalidateQueries({ queryKey: ['swap-requests'] })
      toast.error('This swap is no longer available', { description: `${error.message} The list was refreshed.` })
    },
  })

  if (open.isPending) return <Loading />
  if (open.error && SWAP_WINDOW_CODES.includes(open.error.code)) {
    return (
      <Card>
        <EmptyState icon="lock" title="Swaps aren't available right now" description={open.error.message} />
      </Card>
    )
  }
  if (open.error) {
    return (
      <Card>
        <ErrorState title="Couldn't load the open requests" error={open.error} onRetry={() => open.refetch()} />
      </Card>
    )
  }
  if (!requests.length) {
    return (
      <Card>
        <EmptyState compact
          icon="inbox"
          title="No one has asked for your place yet"
          description={`A request appears here when a student with exactly your courses asks to move into ${ownPair ? pairLabel(ownPair) : 'your group'}.`}
          action={
            <Button size="sm" icon="refresh" loading={open.isFetching} onClick={() => open.refetch()}>
              Check again
            </Button>
          }
        />
      </Card>
    )
  }

  const mine = schedule?.available ? schedule.sessions : []
  const theirWeek = weekSummary(selected.sessions)
  const myWeek = weekSummary(mine)
  return (
    <>
      <Alert tone="info" title={`These students want your place, ${pairLabel(ownPair)}.`}>
        Taking a request swaps your whole schedule with theirs straight away. Their names are never shown, and yours isn't shown to them.
      </Alert>

      <div role="radiogroup" aria-label="Open swap request to compare" className="grid gap-5 md:grid-cols-2">
        {requests.map((request) => (
          <RequestOption key={request.id} request={request} mine={mine} ownPair={ownPair} selected={request.id === selected.id} onSelect={() => setSelectedId(request.id)} />
        ))}
      </div>

      <section aria-live="polite" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-section font-semibold text-ink-strong">{pairLabel(selected.requesterPair)} compared with your schedule</h2>
          <Button variant="primary" icon="swap" onClick={() => setConfirming(true)}>
            Swap into {pairLabel(selected.requesterPair)}
          </Button>
        </div>
        <div className="grid items-start gap-5 xl:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-body font-semibold text-ink-strong">
                <span>{pairLabel(ownPair)}</span>
                <Badge dot={false}>Your schedule</Badge>
              </span>
              <span className="text-small text-ink-muted">{daysOffText(myWeek)}</span>
            </div>
            <WeeklyTimetable mode="compare" density="compact" sessions={mine} slots={schedule?.slots} compareWith={selected.sessions} showLegend={false} label={`Your schedule, ${pairLabel(ownPair)}`} />
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-body font-semibold text-ink-strong">
                <span>{pairLabel(selected.requesterPair)}</span>
                <Badge tone="review" dot={false}>
                  After the swap
                </Badge>
              </span>
              <span className="text-small text-ink-muted">{daysOffText(theirWeek)}</span>
            </div>
            <WeeklyTimetable mode="compare" density="compact" sessions={selected.sessions} slots={schedule?.slots} compareWith={mine} label={`Schedule of ${pairLabel(selected.requesterPair)}`} />
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={confirming}
        tone="default"
        icon="swap"
        title={`Swap into ${pairLabel(selected.requesterPair)}?`}
        description={`You move into ${pairLabel(selected.requesterPair)} and the other student moves into your place, ${pairLabel(ownPair)}. Your whole timetable changes at once.`}
        confirmLabel="Swap schedules"
        loading={complete.isPending}
        error={complete.error && !isGone(complete.error) ? complete.error.message : null}
        onCancel={() => {
          setConfirming(false)
          complete.reset()
        }}
        onConfirm={() => complete.mutate()}
      >
        {hasOpenRequest ? (
          <Alert tone="warning" title="Your own open request will close.">
            It describes your current place, so it no longer applies once you move.
          </Alert>
        ) : null}
      </ConfirmDialog>
    </>
  )
}

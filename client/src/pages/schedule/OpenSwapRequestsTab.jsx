import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import PairChip from '../../components/PairChip.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useOpenSwapRequests } from '../../hooks/useOpenSwapRequests.js'
import { useToast } from '../../hooks/useToast.js'
import { SWAP_STALE_CODES, SWAP_WINDOW_CODES, completeSwapRequest, pairKey, pairLabel } from '../../services/swapRequestService.js'
import SwapComparison from './SwapComparison.jsx'
import SwapOption from './SwapOption.jsx'

// A refusal that means the request was taken, withdrawn or no longer fits.
const isGone = (error) => error?.status === 404 || SWAP_STALE_CODES.includes(error?.code)

function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading open swap requests">
      <Skeleton className="h-12 w-full rounded-md" />
      <Skeleton className="h-16 w-full rounded-lg" />
      <Skeleton className="h-16 w-full rounded-lg" />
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
  return (
    <>
      <Alert tone="info" title={`These students want your place, ${pairLabel(ownPair)}.`}>
        Taking a request swaps your whole schedule with theirs straight away. Their names are never shown, and yours isn't shown to them.
      </Alert>

      <div role="radiogroup" aria-label="Open swap request to compare" className="flex flex-col gap-2">
        {requests.map((request) => (
          <SwapOption
            key={request.id}
            pair={request.requesterPair}
            sessions={request.sessions}
            mine={mine}
            extra={
              <span className="flex flex-wrap items-center gap-1.5 text-small text-ink-muted">
                Wants
                {request.desiredPairs.map((pair) => (
                  <PairChip key={pairKey(pair)} pair={pair} current={Boolean(ownPair) && pairKey(pair) === pairKey(ownPair)} />
                ))}
              </span>
            }
            selected={request.id === selected.id}
            onSelect={() => setSelectedId(request.id)}
          />
        ))}
      </div>

      <SwapComparison
        key={selected.id}
        mine={mine}
        theirs={selected.sessions}
        slots={schedule?.slots}
        ownPair={ownPair}
        otherPair={selected.requesterPair}
        action={
          <Button variant="primary" icon="swap" onClick={() => setConfirming(true)}>
            Swap into {pairLabel(selected.requesterPair)}
          </Button>
        }
      />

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

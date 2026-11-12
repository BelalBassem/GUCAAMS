import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import ToggleChip from '../../components/ui/ToggleChip.jsx'
import { useToast } from '../../hooks/useToast.js'
import { SWAP_STALE_CODES, createSwapRequest, pairKey, pairLabel, updateSwapRequest, withdrawSwapRequest } from '../../services/swapRequestService.js'
import { formatDateTime, plural } from '../../utils/formatters.js'
import { SWAP_REQUEST_STATUS } from '../../utils/statuses.js'

const sameKeys = (first, second) => first.size === second.size && [...first].every((key) => second.has(key))

/**
 * The student's whole-schedule swap request for the active term (reqs 35, 39).
 * Remount it with a key that changes when the open request changes, so the
 * selection starts from what the server holds.
 *
 * groups:       eligible destination pairs, [{ id, groupNumber, tutorialNumber }]
 * openRequest:  the student's Open request (myRequest from swapRequestService) or null
 * swapWindow:   { open, reason }   the term's swap window; outside it nothing can be sent
 */
export default function SwapRequestForm({ groups, openRequest, swapWindow }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const eligibleKeys = new Set(groups.map(pairKey))
  const saved = new Set((openRequest?.preferences ?? []).map(pairKey))
  // Pairs the open request asked for that are no longer eligible: saving drops them.
  const dropped = (openRequest?.preferences ?? []).filter((pair) => !eligibleKeys.has(pairKey(pair)))
  const [selected, setSelected] = useState(() => new Set([...saved].filter((key) => eligibleKeys.has(key))))
  const [confirmWithdraw, setConfirmWithdraw] = useState(false)

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['swap-requests'] })
  const onFailure = (error) => {
    if (SWAP_STALE_CODES.includes(error.code)) refresh()
  }
  const preferences = groups.filter((group) => selected.has(pairKey(group)))

  const save = useMutation({
    mutationFn: () => (openRequest ? updateSwapRequest(openRequest.id, preferences) : createSwapRequest(preferences)),
    onSuccess: (result) => {
      refresh()
      if (!openRequest) toast.success('Swap request sent', { description: `A student in ${preferences.length === 1 ? 'that group' : 'one of those groups'} can now take it.` })
      else if (result.unchanged) toast.success('Nothing changed', { description: 'Your request already asks for these groups.' })
      else toast.success('Swap request updated')
    },
    onError: onFailure,
  })
  const withdraw = useMutation({
    mutationFn: () => withdrawSwapRequest(openRequest.id),
    onSuccess: () => {
      setConfirmWithdraw(false)
      refresh()
      toast.success('Swap request withdrawn', { description: 'Your schedule is unchanged. You can send a new request before the deadline.' })
    },
    onError: onFailure,
  })

  const toggle = (key) =>
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const busy = save.isPending || withdraw.isPending
  const unchanged = openRequest && !dropped.length && sameKeys(selected, saved)
  let saveReason
  if (!swapWindow.open) saveReason = swapWindow.reason
  else if (!groups.length) saveReason = 'No group takes exactly your courses this term'
  else if (!selected.size) saveReason = 'Pick at least one group'
  else if (unchanged) saveReason = 'No changes to save'

  const description = openRequest
    ? `Sent ${formatDateTime(openRequest.submittedAt)}${openRequest.lastEditedAt ? `, last changed ${formatDateTime(openRequest.lastEditedAt)}` : ''}. A student in one of these groups can take it until the swap deadline.`
    : 'Pick every group you would move to. A student in one of them can take your place, and you move into theirs.'

  return (
    <Card>
      <Card.Header
        title={openRequest ? 'Your open swap request' : 'Request a swap'}
        description={description}
        actions={openRequest ? <StatusBadge status={SWAP_REQUEST_STATUS.OPEN} /> : null}
      />
      <Card.Body className="flex flex-col gap-4">
        {dropped.length ? (
          <Alert tone="warning" title={`${dropped.map(pairLabel).join(', ')} ${dropped.length > 1 ? 'are' : 'is'} no longer eligible.`}>
            Saving your request removes {dropped.length > 1 ? 'them' : 'it'}.
          </Alert>
        ) : null}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-small font-medium text-ink-strong">Groups you would move to</legend>
          {groups.length ? (
            <div className="flex flex-wrap gap-2">
              {groups.map((group) => {
                const key = pairKey(group)
                return (
                  <ToggleChip key={key} mono pressed={selected.has(key)} onChange={() => toggle(key)} disabledReason={!swapWindow.open ? swapWindow.reason : undefined} icon={selected.has(key) ? 'check' : undefined}>
                    G{group.groupNumber} · T{group.tutorialNumber}
                  </ToggleChip>
                )
              })}
            </div>
          ) : (
            <p className="text-small text-ink-muted">No group takes exactly your courses this term, so there is nowhere to swap to.</p>
          )}
          <p className="text-small text-ink-muted" aria-live="polite">
            {selected.size ? `${plural(selected.size, 'group')} selected. Compare each one with your schedule below.` : 'None selected yet. Compare the groups below before you choose.'}
          </p>
        </fieldset>
        {save.error && !SWAP_STALE_CODES.includes(save.error.code) ? (
          <Alert tone="danger" title={openRequest ? "Couldn't update your request." : "Couldn't send your request."}>
            {save.error.message}
          </Alert>
        ) : null}
        {save.error && SWAP_STALE_CODES.includes(save.error.code) ? (
          <Alert tone="warning" title="Your request or schedule changed.">
            {save.error.message} The page now shows the latest state.
          </Alert>
        ) : null}
      </Card.Body>
      <Card.Footer>
        {openRequest ? (
          <Button variant="danger-quiet" icon="x" disabled={busy} onClick={() => setConfirmWithdraw(true)}>
            Withdraw request
          </Button>
        ) : null}
        <Button variant="primary" icon={openRequest ? 'check' : 'send'} loading={save.isPending} disabled={busy} disabledReason={saveReason} onClick={() => save.mutate()}>
          {openRequest ? 'Save changes' : 'Send request'}
        </Button>
      </Card.Footer>

      <ConfirmDialog
        open={confirmWithdraw}
        title="Withdraw your swap request?"
        description="Other students can no longer take it. Your schedule stays as it is, and you can send a new request before the swap deadline."
        confirmLabel="Withdraw request"
        icon="x"
        loading={withdraw.isPending}
        error={withdraw.error?.message}
        onCancel={() => {
          setConfirmWithdraw(false)
          withdraw.reset()
        }}
        onConfirm={() => withdraw.mutate()}
      />
    </Card>
  )
}

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Detail from '../../components/ui/Detail.jsx'
import { LOST_FOUND_KEY } from '../../hooks/useLostFoundAccess.js'
import { useToast } from '../../hooks/useToast.js'
import { getAvailableItem, submitClaim } from '../../services/lostFoundService.js'
import { formatDate, formatDateTime } from '../../utils/formatters.js'
import { LOST_FOUND_PATH, LOST_FOUND_TABS, buildingLabel, claimAvailability, dateOnlyAsLocal } from '../../utils/lostFound.js'
import { LOST_ITEM_CLAIM_STATUS } from '../../utils/statuses.js'

// One available item for a student (GET /lost-found/items/:id) and its Request
// claim action (POST /lost-found/items/:id/claims). Only the public item is
// read: no inventory reference, staff or other claimants. The item stays
// available until the room's staff check ownership in person and accept a claim.
export default function StudentItemDetail({ itemId, access, back }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  const query = useQuery({
    queryKey: [LOST_FOUND_KEY, 'item', itemId],
    queryFn: () => getAvailableItem(itemId),
    retry: (failures, error) => failures < 1 && (!error?.status || error.status >= 500),
  })

  const claim = useMutation({
    mutationFn: () => submitClaim(itemId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [LOST_FOUND_KEY] })
      setConfirming(false)
      toast.success('Claim requested', { description: `Bring proof that it is yours to the ${buildingLabel(query.data.roomBuilding)} Lost & Found room.` })
    },
    onError: (error) => {
      // The item or this student's claim changed meanwhile: show the current state.
      queryClient.invalidateQueries({ queryKey: [LOST_FOUND_KEY, 'item', itemId] })
      if (error.code === 'STUDENT_ID_MISSING') queryClient.invalidateQueries({ queryKey: [LOST_FOUND_KEY, 'me'] })
    },
  })

  const notFound = query.error?.status === 404 || query.error?.status === 400
  if (query.isPending || query.error) {
    return (
      <>
        <PageHeader title="Lost item" back={back} />
        <Card>
          {query.isPending ? (
            <Card.Body>
              <LoadingSection label="Loading item…" shape="card" />
            </Card.Body>
          ) : notFound ? (
            <EmptyState
              icon="search"
              title="This item is no longer listed"
              description="It may have been collected by its owner. Check My claims for the claims you made."
              action={<Button to={`${LOST_FOUND_PATH}/${LOST_FOUND_TABS.MY_CLAIMS}`} icon="arrow-right">Go to My claims</Button>}
            />
          ) : (
            <ErrorState title="Couldn't load this item" error={query.error} onRetry={() => query.refetch()} />
          )}
        </Card>
      </>
    )
  }

  const item = query.data
  const room = `${buildingLabel(item.roomBuilding)} Lost & Found room`
  const availability = claimAvailability(access, item)
  const myStatus = item.myClaim?.status

  const openConfirm = () => {
    claim.reset()
    setConfirming(true)
  }

  return (
    <>
      <PageHeader
        title={item.name}
        back={back}
        badge={myStatus ? <StatusBadge status={myStatus} /> : undefined}
        meta={[item.categoryLabel, `Collect from the ${room}`]}
        actions={
          <Button variant="primary" icon="send" onClick={openConfirm} disabledReason={availability.allowed ? undefined : availability.reason}>
            Request claim
          </Button>
        }
      />

      {myStatus === LOST_ITEM_CLAIM_STATUS.PENDING ? (
        <Alert tone="info" title={`You requested this item on ${formatDateTime(item.myClaim.requestedAt)}.`}>
          Go to the {room} with proof that it is yours. The staff hand it over after checking, and your claim then shows as Accepted.
        </Alert>
      ) : myStatus === LOST_ITEM_CLAIM_STATUS.REJECTED ? (
        <Alert tone="warning" title="Your last claim for this item was not accepted.">
          If it is yours, you can request it again and bring proof of ownership to the {room}.
        </Alert>
      ) : null}

      <Card>
        <Card.Header title="Item" />
        <Card.Body className="flex flex-col gap-5">
          <p className="whitespace-pre-line text-body text-ink">{item.description}</p>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Category">{item.categoryLabel}</Detail>
            <Detail label="Collect from">{room}</Detail>
            <Detail label="Found in">{item.foundBuilding ? buildingLabel(item.foundBuilding) : 'Not recorded'}</Detail>
            <Detail label="Where">{item.locationDetails ?? 'Not recorded'}</Detail>
            <Detail label="Found on">{item.dateFound ? formatDate(dateOnlyAsLocal(item.dateFound)) : 'Not recorded'}</Detail>
            <Detail label="Handed in">{formatDate(item.dateReceived)}</Detail>
          </dl>
        </Card.Body>
      </Card>

      <ConfirmDialog
        open={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => claim.mutate()}
        tone="default"
        title={`Request "${item.name}"?`}
        description="The Lost & Found staff will see your name, student ID and email with your claim."
        confirmLabel="Request claim"
        loading={claim.isPending}
        error={claim.error?.message}
      >
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-body text-ink">
          <li>Go to the {room}.</li>
          <li>Bring proof that the item is yours, such as a matching description, photo or ID.</li>
          <li>The staff hand it over after checking. Until then it stays listed for other students.</li>
        </ol>
      </ConfirmDialog>
    </>
  )
}

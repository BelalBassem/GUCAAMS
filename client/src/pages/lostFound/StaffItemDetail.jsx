import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import { LOST_FOUND_KEY } from '../../hooks/useLostFoundAccess.js'
import { getStaffItem } from '../../services/lostFoundService.js'
import { formatDate, formatDateTime } from '../../utils/formatters.js'
import { CLAIM_DECISIONS, CLAIM_RESOLUTION_LABELS, buildingLabel, canDecideClaim, canManageBuilding, dateOnlyAsLocal } from '../../utils/lostFound.js'
import { LOST_ITEM_CLAIM_STATUS, LOST_ITEM_STATUS } from '../../utils/statuses.js'
import ClaimDecisionDialog from './ClaimDecisionDialog.jsx'

// One item for its building's worker or a Coordinator
// (GET /lost-found/staff/items/:id): the inventory reference, the record the
// server keeps, collection details once claimed, and every claim on it.
export default function StaffItemDetail({ itemId, access, back }) {
  const [deciding, setDeciding] = useState(null)
  const query = useQuery({
    queryKey: [LOST_FOUND_KEY, 'staff-item', itemId],
    queryFn: () => getStaffItem(itemId),
    retry: (failures, error) => failures < 1 && (!error?.status || error.status >= 500),
  })
  // 400 is an id the server can't read: the same dead end as a missing item.
  const notFound = query.error?.status === 404 || query.error?.status === 400
  const item = query.data?.item
  const claims = query.data?.claims ?? []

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
              title="Item not found"
              description="It may belong to a room you do not manage, or have passed its retention period."
              action={<Button to={back.to} icon="arrow-left">Back to {back.label}</Button>}
            />
          ) : (
            <ErrorState title="Couldn't load this item" error={query.error} onRetry={() => query.refetch()} />
          )}
        </Card>
      </>
    )
  }

  const manages = canManageBuilding(access, item.roomBuilding)
  const pending = claims.filter((claim) => claim.status === LOST_ITEM_CLAIM_STATUS.PENDING).length
  const claimed = item.status === LOST_ITEM_STATUS.CLAIMED

  const claimColumns = [
    {
      key: 'student',
      header: 'Claimant',
      render: (row) => (
        <span className="flex flex-col py-1">
          <span className="font-medium text-ink-strong">{row.student.fullName ?? 'Unavailable student'}</span>
          <span className="font-mono text-caption text-ink-muted">{row.student.studentId}</span>
        </span>
      ),
    },
    { key: 'email', header: 'Email', hideBelow: 'lg', render: (row) => row.student.email ?? '—' },
    { key: 'requestedAt', header: 'Requested', mono: true, render: (row) => formatDateTime(row.requestedAt, '—') },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <span className="flex flex-col items-start gap-0.5 py-1">
          <StatusBadge status={row.status} />
          {row.resolution && row.status !== LOST_ITEM_CLAIM_STATUS.PENDING ? (
            <span className="text-caption text-ink-muted">{CLAIM_RESOLUTION_LABELS[row.resolution] ?? row.resolution}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'decision',
      header: 'Decision',
      hideBelow: 'md',
      render: (row) =>
        row.decidedAt ? (
          <span className="flex flex-col py-1">
            <span>{row.decidedBy?.fullName ?? 'Lost & Found staff'}, {formatDateTime(row.decidedAt)}</span>
            {row.decisionNote ? <span className="text-caption text-ink-muted">{row.decisionNote}</span> : null}
          </span>
        ) : (
          <span className="text-ink-muted">Awaiting decision</span>
        ),
    },
    ...(claims.some((claim) => canDecideClaim(access, claim))
      ? [
          {
            key: 'actions',
            header: 'Actions',
            srOnly: true,
            align: 'right',
            render: (row) =>
              canDecideClaim(access, row) ? (
                <span className="inline-flex gap-2">
                  <Button size="sm" variant="danger-quiet" onClick={() => setDeciding({ decision: CLAIM_DECISIONS.REJECT, claim: row })}>
                    Reject
                  </Button>
                  <Button size="sm" variant="dark" icon="check" onClick={() => setDeciding({ decision: CLAIM_DECISIONS.ACCEPT, claim: row })}>
                    Accept
                  </Button>
                </span>
              ) : null,
          },
        ]
      : []),
  ]

  return (
    <>
      <PageHeader
        title={item.name}
        back={back}
        badge={<StatusBadge status={item.status} />}
        meta={[<span key="ref" className="font-mono">{item.inventoryReference}</span>, item.categoryLabel, `${buildingLabel(item.roomBuilding)} room`]}
      />

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <Card.Header title="Item" />
          <Card.Body className="flex flex-col gap-5">
            <p className="whitespace-pre-line text-body text-ink">{item.description}</p>
            <dl className="grid gap-4 sm:grid-cols-2">
              <Detail label="Inventory reference" mono>{item.inventoryReference}</Detail>
              <Detail label="Category">{item.categoryLabel}</Detail>
              <Detail label="Found in">{item.foundBuilding ? buildingLabel(item.foundBuilding) : 'Not recorded'}</Detail>
              <Detail label="Where">{item.locationDetails ?? 'Not recorded'}</Detail>
              <Detail label="Date found">{item.dateFound ? formatDate(dateOnlyAsLocal(item.dateFound)) : 'Not recorded'}</Detail>
              <Detail label="Stored in">{`${buildingLabel(item.roomBuilding)} Lost & Found room`}</Detail>
            </dl>
          </Card.Body>
        </Card>

        <div className="flex flex-col gap-5">
          <Card>
            <Card.Header title="Record" />
            <Card.Body>
              <dl className="flex flex-col gap-4">
                <Detail label="Received">{formatDateTime(item.dateReceived)}</Detail>
                <Detail label="Registered by">{item.registeredBy?.fullName ?? 'Not recorded'}</Detail>
                <Detail label="Kept until">{formatDate(item.retainUntil)}</Detail>
                <Detail label="Term">{[item.academicTerm?.name, item.academicYear].filter(Boolean).join(' · ') || 'Not recorded'}</Detail>
              </dl>
            </Card.Body>
          </Card>
          {claimed ? (
            <Card>
              <Card.Header title="Collection" />
              <Card.Body>
                <dl className="flex flex-col gap-4">
                  <Detail label="Collected by">
                    {item.claimedBy?.fullName ?? 'Unavailable student'}
                    {item.claimedBy?.studentId ? <span className="ml-2 font-mono text-small text-ink-muted">{item.claimedBy.studentId}</span> : null}
                  </Detail>
                  <Detail label="Collected">{formatDateTime(item.collectedAt)}</Detail>
                  <Detail label="Handed over by">{item.handedOverBy?.fullName ?? 'Not recorded'}</Detail>
                </dl>
              </Card.Body>
            </Card>
          ) : null}
        </div>
      </div>

      <section className="flex flex-col gap-3" aria-label="Claims on this item">
        {pending && !manages ? (
          <Alert tone="locked" title="Read-only.">
            Only the {buildingLabel(item.roomBuilding)} Lost & Found staff can accept or reject these claims.
          </Alert>
        ) : null}
        <DataTable
          caption="Claims on this item, newest first"
          toolbar={<span className="font-medium text-ink-strong">Claims</span>}
          columns={claimColumns}
          rows={claims}
          empty={{ icon: 'inbox', title: 'No claims yet.', description: 'Claims appear here when students request this item.' }}
        />
      </section>
      {deciding ? <ClaimDecisionDialog decision={deciding.decision} claim={deciding.claim} onClose={() => setDeciding(null)} /> : null}
    </>
  )
}

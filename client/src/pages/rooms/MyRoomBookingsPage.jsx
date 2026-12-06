import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import { useToast } from '../../hooks/useToast.js'
import { SIGNPOST_PATH } from '../../routes/routeConfig.js'
import {
  BOOKINGS_WHEN,
  cancelRoomBooking,
  getMyRoomBookings,
  getRoomAvailability,
  ROOM_BOOKING_STATUS,
  ROOM_TYPE_LABELS,
  roomFinderKeys,
  serverDateLabel,
} from '../../services/roomFinderService.js'
import { plural } from '../../utils/formatters.js'

// My room bookings (GUC Room Finder, Sprint 3), every role that can book:
// upcoming bookings with Cancel, and past ones (ended or cancelled).

const TABS = [
  { key: BOOKINGS_WHEN.UPCOMING, label: 'Upcoming' },
  { key: BOOKINGS_WHEN.PAST, label: 'Past' },
]

function bookingStatus(booking) {
  if (booking.status === ROOM_BOOKING_STATUS.ACTIVE && booking.ended) return ROOM_BOOKING_STATUS.ENDED
  return booking.status
}

export default function MyRoomBookingsPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const when = params.get('when') === BOOKINGS_WHEN.PAST ? BOOKINGS_WHEN.PAST : BOOKINGS_WHEN.UPCOMING
  const upcoming = when === BOOKINGS_WHEN.UPCOMING
  const [cancelling, setCancelling] = useState(null)

  const query = useQuery({
    queryKey: roomFinderKeys.myBookings(when),
    queryFn: () => getMyRoomBookings(when),
    retry: false,
  })
  // The upcoming list is also counted against the student limit on the Past tab.
  const upcomingQuery = useQuery({
    queryKey: roomFinderKeys.myBookings(BOOKINGS_WHEN.UPCOMING),
    queryFn: () => getMyRoomBookings(BOOKINGS_WHEN.UPCOMING),
    retry: false,
  })
  // The booking rules (the student limit) come with the room availability.
  const rulesQuery = useQuery({
    queryKey: [...roomFinderKeys.all, 'rules'],
    queryFn: () => getRoomAvailability({}),
    select: (data) => data.rules,
    retry: false,
  })
  const limit = rulesQuery.data?.upcomingLimit ?? null
  const held = upcomingQuery.data?.length ?? null

  const cancel = useMutation({
    mutationFn: (booking) => cancelRoomBooking(booking.id),
    onSuccess: (booking) => {
      setCancelling(null)
      toast.success('Booking cancelled', { description: `${booking.room?.location}, ${serverDateLabel(booking.date, booking.day)}, slot ${booking.slot} is free again.` })
    },
    // A refusal is shown inside the dialog; either way the lists are read again.
    onSettled: () => queryClient.invalidateQueries({ queryKey: roomFinderKeys.all }),
  })

  const columns = [
    { key: 'room', header: 'Room', mono: true, render: (booking) => <span className="font-medium text-ink-strong">{booking.room?.location ?? 'Unavailable'}</span> },
    { key: 'type', header: 'Type', hideBelow: 'lg', render: (booking) => ROOM_TYPE_LABELS[booking.room?.type] ?? booking.room?.type ?? '—' },
    { key: 'date', header: 'Date', mono: true, render: (booking) => serverDateLabel(booking.date, booking.day) },
    { key: 'slot', header: 'Slot', mono: true, render: (booking) => `${booking.slot} · ${booking.startTime}–${booking.endTime}` },
    { key: 'purpose', header: 'Purpose', hideBelow: 'md', render: (booking) => booking.purpose ?? '—' },
    { key: 'status', header: 'Status', render: (booking) => <StatusBadge status={bookingStatus(booking)} /> },
    ...(upcoming ? [{
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      render: (booking) => (
        <Button size="sm" variant="danger-quiet" icon="x" onClick={(event) => { event.stopPropagation(); cancel.reset(); setCancelling(booking) }}>
          Cancel booking
        </Button>
      ),
    }] : []),
  ]

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Campus', to: SIGNPOST_PATH }, { label: 'My room bookings' }]}
        title="My room bookings"
        meta={[held != null ? `${plural(held, 'upcoming booking')}` : null]}
        actions={<Button variant="primary" icon="search" to="/rooms">Find a free room</Button>}
      />

      {limit != null ? (
        <Alert tone={held != null && held >= limit ? 'warning' : 'info'} title={`You can hold ${plural(limit, 'upcoming booking')}.`}>
          {held != null && held >= limit
            ? 'You have reached the limit. Cancel one, or wait until one ends, to book another room.'
            : 'Students book tutorial rooms and labs, one slot at a time, up to 7 days ahead.'}
        </Alert>
      ) : null}

      <Tabs
        label="Bookings"
        tabs={TABS.map((tab) => ({ ...tab, count: tab.key === BOOKINGS_WHEN.UPCOMING ? held ?? undefined : undefined }))}
        value={when}
        onChange={(key) => setParams(key === BOOKINGS_WHEN.PAST ? { when: key } : {}, { replace: true })}
      />

      <DataTable
        caption={upcoming ? 'My upcoming room bookings' : 'My past room bookings'}
        columns={columns}
        rows={query.data ?? []}
        rowKey={(booking) => booking.id}
        loading={query.isPending}
        error={query.error}
        onRetry={query.refetch}
        errorTitle="Couldn't load your bookings"
        onRowClick={(booking) => booking.room?.id && navigate(`/rooms/${booking.room.id}`)}
        rowLabel={(booking) => `Open ${booking.room?.location ?? 'room'}`}
        empty={upcoming
          ? { icon: 'calendar', title: 'No upcoming bookings', description: 'Find a free room and book it; it appears here until its slot ends.', action: <Button variant="secondary" to="/rooms">Find a free room</Button> }
          : { icon: 'history', title: 'No past bookings', description: 'Bookings move here once their slot ends or you cancel them.' }}
      />

      <ConfirmDialog
        open={Boolean(cancelling)}
        onCancel={() => setCancelling(null)}
        onConfirm={() => cancel.mutate(cancelling)}
        title={cancelling ? `Cancel your booking of ${cancelling.room?.location}?` : ''}
        description={cancelling ? `${serverDateLabel(cancelling.date, cancelling.day)}, slot ${cancelling.slot} (${cancelling.startTime}–${cancelling.endTime}). The room becomes free for others to book.` : ''}
        confirmLabel="Cancel booking"
        cancelLabel="Keep booking"
        icon="x"
        loading={cancel.isPending}
        error={cancel.error?.message}
      />
    </>
  )
}

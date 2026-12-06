import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import LoadingSection from '../../components/LoadingSection.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import WeeklyTimetable from '../../components/WeeklyTimetable.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Tabs from '../../components/ui/Tabs.jsx'
import BookRoomDialog from './BookRoomDialog.jsx'
import { useToast } from '../../hooks/useToast.js'
import {
  cancelRoomBooking,
  getRoomTimetable,
  LECTURE_HALLS_BUILDING,
  ROOM_TYPE_LABELS,
  roomFinderKeys,
  serverDateLabel,
} from '../../services/roomFinderService.js'
import { ROLE_LABELS } from '../../utils/roles.js'
import { groupLabel } from '../../utils/templates.js'
import { SESSION_TYPES, WEEK_PATTERNS } from '../../utils/timetable.js'

// One room of the GUC Room Finder (Sprint 3), every role: its weekly classes
// for odd or even teaching weeks, and its upcoming bookings, with Cancel on the
// viewer's own. The current week comes from the server, never the browser clock.

const PARITY = { ODD: 'ODD', EVEN: 'EVEN' }
const PARITY_PATTERN = { [PARITY.ODD]: WEEK_PATTERNS.ODD_WEEKS, [PARITY.EVEN]: WEEK_PATTERNS.EVEN_WEEKS }

function placeLabel(room) {
  if (room.building === LECTURE_HALLS_BUILDING || room.floor == null) return room.buildingLabel
  return `Building ${room.buildingLabel} · Floor ${room.floor}`
}

// The server's class in this room, in the shape WeeklyTimetable draws.
function toSession(session, room) {
  return {
    id: `${session.day}-${session.slot}-${session.courseCode}-${session.componentType}-${session.weekPattern}-${session.groupNumber ?? ''}-${session.tutorialNumber ?? ''}`,
    day: session.day,
    slot: session.slot,
    code: session.courseCode,
    name: session.courseName,
    type: session.componentType,
    group: groupLabel(session.componentType, session.groupNumber, session.tutorialNumber),
    groupNumber: session.groupNumber,
    tutorialNumber: session.tutorialNumber,
    room: room.location,
    instructor: session.instructor ? { name: session.instructor } : null,
    weekPattern: session.weekPattern,
  }
}

function bookedByLabel(booking) {
  if (booking.mine) return 'You'
  if (!booking.bookedBy) return 'Booked'
  return `${ROLE_LABELS[booking.bookedBy.role] ?? booking.bookedBy.role}: ${booking.bookedBy.fullName}`
}

function Timetable({ data }) {
  const current = data.currentWeek?.weekParity ?? PARITY.ODD
  const [parity, setParity] = useState(current)
  const pattern = PARITY_PATTERN[parity]
  const sessions = data.sessions
    .filter((session) => session.weekPattern === WEEK_PATTERNS.EVERY_WEEK || session.weekPattern === pattern)
    .map((session) => toSession(session, data.room))
  const description = data.currentWeek
    ? `This is week ${data.currentWeek.teachingWeek}, an ${data.currentWeek.weekParity.toLowerCase()} week.`
    : 'Teaching is not running this week.'

  return (
    <Card>
      <Card.Header
        title="Weekly classes"
        description={description}
        actions={(
          <Tabs
            label="Teaching week"
            tabs={[{ key: PARITY.ODD, label: 'Odd weeks' }, { key: PARITY.EVEN, label: 'Even weeks' }]}
            value={parity}
            onChange={setParity}
          />
        )}
      />
      <Card.Body>
        <WeeklyTimetable
          mode="read"
          sessions={sessions}
          daysOff={[]}
          label={`Classes in ${data.room.location}, ${parity === PARITY.ODD ? 'odd' : 'even'} weeks`}
          summary={[{ label: 'Classes', value: sessions.length, mono: true }]}
        />
      </Card.Body>
    </Card>
  )
}

function UpcomingBookings({ data }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [cancelling, setCancelling] = useState(null)
  const cancel = useMutation({
    mutationFn: (booking) => cancelRoomBooking(booking.bookingId),
    onSuccess: (booking) => {
      setCancelling(null)
      toast.success('Booking cancelled', { description: `${booking.room?.location ?? data.room.location}, ${serverDateLabel(booking.date, booking.day)}, slot ${booking.slot} is free again.` })
    },
    // The server's refusal is shown inside the dialog; the lists may have moved on.
    onSettled: () => queryClient.invalidateQueries({ queryKey: roomFinderKeys.all }),
  })

  const columns = [
    { key: 'date', header: 'Date', mono: true, render: (booking) => serverDateLabel(booking.date, booking.day) },
    { key: 'slot', header: 'Slot', mono: true, render: (booking) => `${booking.slot} · ${booking.startTime}–${booking.endTime}` },
    { key: 'bookedBy', header: 'Booked by', render: bookedByLabel },
    { key: 'purpose', header: 'Purpose', hideBelow: 'md', render: (booking) => booking.purpose ?? '—' },
    {
      key: 'actions',
      header: 'Actions',
      srOnly: true,
      align: 'right',
      render: (booking) => (booking.mine && booking.bookingId ? (
        <Button size="sm" variant="danger-quiet" icon="x" onClick={(event) => { event.stopPropagation(); cancel.reset(); setCancelling(booking) }}>
          Cancel booking
        </Button>
      ) : null),
    },
  ]

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-section font-semibold text-ink-strong">Upcoming bookings</h2>
      <DataTable
        caption={`Upcoming bookings of ${data.room.location}`}
        columns={columns}
        rows={data.bookings}
        rowKey={(booking) => `${booking.date}-${booking.slot}-${booking.bookingId ?? ''}`}
        empty={{ icon: 'calendar', title: 'No upcoming bookings', description: 'Bookings of this room appear here until their slot ends.' }}
      />
      <ConfirmDialog
        open={Boolean(cancelling)}
        onCancel={() => setCancelling(null)}
        onConfirm={() => cancel.mutate(cancelling)}
        title={cancelling ? `Cancel your booking of ${data.room.location}?` : ''}
        description={cancelling ? `${serverDateLabel(cancelling.date, cancelling.day)}, slot ${cancelling.slot} (${cancelling.startTime}–${cancelling.endTime}). The room becomes free for others to book.` : ''}
        confirmLabel="Cancel booking"
        cancelLabel="Keep booking"
        icon="x"
        loading={cancel.isPending}
        error={cancel.error?.message}
      />
    </section>
  )
}

export default function RoomDetailPage() {
  const { roomId } = useParams()
  const [booking, setBooking] = useState(false)
  const query = useQuery({
    queryKey: roomFinderKeys.timetable(roomId),
    queryFn: () => getRoomTimetable(roomId),
    retry: false,
  })
  const data = query.data
  const back = { label: 'Room Finder', to: '/rooms' }

  if (query.isPending) {
    return (
      <>
        <PageHeader title="Room" back={back} />
        <LoadingSection label="Loading room…" shape="timetable" />
      </>
    )
  }
  if (query.error) {
    return (
      <>
        <PageHeader title="Room" back={back} />
        <ErrorState title="Couldn't load this room" error={query.error} onRetry={query.refetch} />
      </>
    )
  }

  // Lecture halls are for coordinators only; administrators never book.
  const bookable = data.rules.canBook && (data.room.type !== SESSION_TYPES.LECTURE || data.rules.canBookHalls)
    && Boolean(data.rules.lastBookableDate && data.today && data.rules.lastBookableDate >= data.today)

  return (
    <>
      <PageHeader
        back={back}
        title={<span className="font-mono">{data.room.location}</span>}
        meta={[ROOM_TYPE_LABELS[data.room.type] ?? data.room.type, placeLabel(data.room), data.term?.name ?? null]}
        actions={bookable ? <Button variant="primary" icon="plus" onClick={() => setBooking(true)}>Book this room</Button> : null}
      />
      <Timetable key={data.currentWeek?.weekParity ?? 'none'} data={data} />
      <UpcomingBookings data={data} />
      <BookRoomDialog open={booking} onClose={() => setBooking(false)} room={data.room} rules={data.rules} today={data.today} />
    </>
  )
}

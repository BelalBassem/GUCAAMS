import { useDeferredValue, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import DataTable from '../../components/DataTable.jsx'
import FilterBar from '../../components/FilterBar.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import BookRoomDialog from './BookRoomDialog.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Select from '../../components/ui/Select.jsx'
import { SIGNPOST_PATH } from '../../routes/routeConfig.js'
import {
  buildingLabel,
  getRoomAvailability,
  ROOM_AVAILABILITY,
  ROOM_STATUS_FILTER,
  ROOM_TYPE_LABELS,
  roomFinderKeys,
} from '../../services/roomFinderService.js'
import { plural } from '../../utils/formatters.js'
import { ROLE_LABELS } from '../../utils/roles.js'
import { dayLabel, SESSION_TYPE_LABELS, SESSION_TYPES, SLOTS } from '../../utils/timetable.js'

// GUC Room Finder (Sprint 3), every role. Rooms with no class and no booking
// now, or at a chosen date and slot. "Now", "today", the slot and the teaching
// week come from the server (`at`), never from the browser clock, and the Now
// view refetches every minute so it moves on to the next slot by itself.

const REFRESH_MS = 60_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const FILTER_KEYS = ['search', 'type', 'building', 'floor', 'status']

// "Sunday 6 Dec" from the server's date and day, without a Date object, so the
// browser's time zone can never shift the day.
function dayAndDate(at) {
  const [, month, day] = (at?.date ?? '').split('-').map(Number)
  if (!month || !day) return null
  return `${dayLabel(at.day)} ${day} ${MONTHS[month - 1]}`
}

// "Sunday 6 Dec · Slot 3 · 11:45–13:15 · Week 9 (odd)"
function atSummary(at) {
  if (!at) return null
  return [
    dayAndDate(at),
    at.slot ? `Slot ${at.slot}` : null,
    at.startTime && at.endTime ? `${at.startTime}–${at.endTime}` : null,
    at.teachingWeek ? `Week ${at.teachingWeek}${at.weekParity ? ` (${at.weekParity.toLowerCase()})` : ''}` : null,
  ].filter(Boolean).join(' · ')
}

function atState(at) {
  if (!at?.slot) return null
  if (at.ended) return 'This slot has ended'
  if (at.inProgress) return 'In progress'
  return at.mode === 'NOW' ? 'Next slot' : null
}

// "CSEN 701 Lecture · Group 3"
function classLabel(occupant) {
  const component = SESSION_TYPE_LABELS[occupant.componentType] ?? occupant.componentType
  const group = occupant.componentType === SESSION_TYPES.LECTURE || !occupant.tutorialNumber
    ? (occupant.groupNumber ? `Group ${occupant.groupNumber}` : null)
    : `Tutorial ${occupant.tutorialNumber}`
  return [[occupant.courseCode, component].filter(Boolean).join(' '), group, occupant.elective ? 'Elective' : null].filter(Boolean).join(' · ')
}

function bookingLabel(occupant) {
  if (occupant.mine) return ['Booked by you', occupant.purpose].filter(Boolean).join(' – ')
  if (!occupant.bookedBy) return 'Booked'
  const who = `${ROLE_LABELS[occupant.bookedBy.role] ?? occupant.bookedBy.role}: ${occupant.bookedBy.fullName}`
  return [who, occupant.purpose].filter(Boolean).join(' – ')
}

function Details({ room }) {
  if (room.status === ROOM_AVAILABILITY.FREE) {
    return room.freeUntil ? `Free until ${room.freeUntil.time}` : 'Free for the rest of the day'
  }
  const occupant = room.occupant
  if (!occupant) return 'In use'
  if (occupant.kind === 'CLASS') {
    return (
      <span className="flex flex-col">
        <span>{classLabel(occupant)}</span>
        {occupant.courseName ? <span className="text-small text-ink-muted">{occupant.courseName}</span> : null}
      </span>
    )
  }
  return bookingLabel(occupant)
}

function placeLabel(room) {
  if (room.building === 'H' || room.floor == null) return room.buildingLabel ?? 'Unavailable'
  return `${room.buildingLabel} · Floor ${room.floor}`
}

const COLUMNS = [
  { key: 'location', header: 'Room', mono: true, render: (room) => <span className="font-medium text-ink-strong">{room.location}</span> },
  { key: 'type', header: 'Type', render: (room) => ROOM_TYPE_LABELS[room.type] ?? room.type },
  { key: 'place', header: 'Building', render: placeLabel, hideBelow: 'md' },
  { key: 'status', header: 'Status', render: (room) => <StatusBadge status={room.status} /> },
  { key: 'details', header: 'Details', render: (room) => <Details room={room} /> },
]

// Choose a date and slot to look at, or go back to now. Only the server knows
// "today": it is the date of the Now view.
function SlotChooser({ today, chosen, initialDate, initialSlot, onShow, onBackToNow }) {
  const [date, setDate] = useState(initialDate ?? '')
  const [slot, setSlot] = useState(initialSlot ? String(initialSlot) : '')
  const [errors, setErrors] = useState({})

  function validate() {
    const next = {}
    if (!date) next.date = 'Choose a date'
    else if (today && date < today) next.date = 'Choose today or a later date'
    if (!slot) next.slot = 'Choose a slot'
    setErrors(next)
    return Object.keys(next).length === 0
  }

  function submit(event) {
    event.preventDefault()
    if (validate()) onShow({ date, slot: Number(slot) })
  }

  return (
    <Card>
      <form className="flex flex-wrap items-end gap-3 p-5" onSubmit={submit} noValidate>
        <Field label="Date" error={errors.date} className="w-44">
          {(props) => <Input {...props} type="date" mono min={today ?? undefined} value={date} onChange={(event) => setDate(event.target.value)} onBlur={() => errors.date && validate()} />}
        </Field>
        <Field label="Slot" error={errors.slot} className="w-52">
          {(props) => (
            <Select
              {...props}
              placeholder="Choose a slot"
              options={SLOTS.map((s) => ({ value: String(s.slot), label: `Slot ${s.slot} · ${s.start}–${s.end}` }))}
              value={slot}
              onChange={(event) => setSlot(event.target.value)}
              onBlur={() => errors.slot && validate()}
            />
          )}
        </Field>
        <div className="flex gap-2 pb-px">
          {chosen ? <Button type="button" variant="secondary" icon="clock" onClick={onBackToNow}>Back to now</Button> : null}
          <Button type="submit" variant="primary" icon="search">Show rooms</Button>
        </div>
      </form>
    </Card>
  )
}

export default function RoomFinderPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const [booking, setBooking] = useState(null)
  const chosenDate = params.get('date') ?? ''
  const chosenSlot = Number(params.get('slot')) || null
  const chosen = Boolean(chosenDate && chosenSlot)
  const search = params.get('search') ?? ''
  const deferredSearch = useDeferredValue(search)
  const statusParam = params.get('status')
  const status = statusParam ?? ROOM_AVAILABILITY.FREE
  const filters = {
    type: params.get('type') ?? '',
    building: params.get('building') ?? '',
    floor: params.get('floor') ?? '',
    search: deferredSearch.trim(),
    status,
  }

  // The Now view is always loaded: it says what "today" is, even while a
  // chosen date and slot are shown.
  const nowQuery = useQuery({
    queryKey: roomFinderKeys.availability({ ...filters, date: null, slot: null }),
    queryFn: () => getRoomAvailability(filters),
    refetchInterval: REFRESH_MS,
    placeholderData: (previous) => previous,
    retry: false,
  })
  const chosenQuery = useQuery({
    queryKey: roomFinderKeys.availability({ ...filters, date: chosenDate, slot: chosenSlot }),
    queryFn: () => getRoomAvailability({ ...filters, date: chosenDate, slot: chosenSlot }),
    enabled: chosen,
    placeholderData: (previous) => previous,
    retry: false,
  })
  const query = chosen ? chosenQuery : nowQuery
  const data = query.data
  const now = nowQuery.data?.at ?? null
  const today = now?.date ?? null
  const at = data?.at ?? null

  function update(changes) {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const [key, value] of Object.entries(changes)) {
        if (value === '' || value == null) next.delete(key)
        else next.set(key, String(value))
      }
      return next
    }, { replace: true })
  }

  const options = data?.filterOptions ?? nowQuery.data?.filterOptions ?? { types: [], buildings: [], floors: [] }
  const filterDefs = [
    { key: 'type', label: 'Type', options: options.types.map((value) => ({ value, label: ROOM_TYPE_LABELS[value] ?? value })) },
    { key: 'building', label: 'Building', options: options.buildings.map((value) => ({ value, label: buildingLabel(value) })) },
    { key: 'status', label: 'Status', options: [{ value: ROOM_AVAILABILITY.FREE, label: 'Free' }, { value: ROOM_AVAILABILITY.BUSY, label: 'Busy' }] },
    { key: 'floor', label: 'Floor', options: options.floors.map((value) => ({ value: String(value), label: `Floor ${value}` })) },
  ]
  // "Any status" in the bar is every room; with no choice in the address, free rooms show.
  const values = { type: filters.type, building: filters.building, floor: filters.floor, status: status === ROOM_STATUS_FILTER.ALL ? '' : status }

  const counts = data?.counts
  const notice = !chosen ? data?.notice : null
  const rows = data?.rooms ?? []
  const state = atState(at)
  const nothingShown = Boolean(notice)
  const rules = data?.rules ?? nowQuery.data?.rules ?? null
  // Administrators (canBook false) never see a Book button.
  const columns = rules?.canBook
    ? [...COLUMNS, {
        key: 'book',
        header: 'Book',
        srOnly: true,
        align: 'right',
        render: (room) => (room.canBook ? (
          <Button size="sm" variant="secondary" icon="plus" onClick={(event) => { event.stopPropagation(); setBooking(room) }}>
            Book
          </Button>
        ) : null),
      }]
    : COLUMNS

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Campus', to: SIGNPOST_PATH }, { label: 'Room Finder' }]}
        title="Room Finder"
        meta={[
          chosen ? 'Chosen date and slot' : 'Now',
          atSummary(at),
          state,
          data?.term?.name ?? null,
        ]}
      />

      {notice ? (
        <Alert tone="info" title={notice.message}>
          Choose a date and slot below to see which rooms are free then.
        </Alert>
      ) : null}
      {at?.ended ? (
        <Alert tone="locked" title="This slot has ended.">
          Rooms are shown as they were; nothing can be booked for it.
        </Alert>
      ) : null}

      <SlotChooser
        key={`${chosenDate}:${chosenSlot}:${today}`}
        today={today}
        chosen={chosen}
        initialDate={chosen ? chosenDate : today}
        initialSlot={chosen ? chosenSlot : now?.slot}
        onShow={({ date, slot }) => update({ date, slot })}
        onBackToNow={() => update({ date: '', slot: '' })}
      />

      <FilterBar
        search={{ value: search, onChange: (value) => update({ search: value }), placeholder: 'Search room, for example C5.204' }}
        filters={filterDefs}
        values={values}
        onChange={(key, value) => update(key === 'status' ? { status: value || ROOM_STATUS_FILTER.ALL } : { [key]: value })}
        onClear={() => update({ ...Object.fromEntries(FILTER_KEYS.map((key) => [key, ''])), status: ROOM_STATUS_FILTER.ALL })}
      />

      <BookRoomDialog
        open={Boolean(booking)}
        onClose={() => setBooking(null)}
        room={booking}
        rules={rules}
        today={today}
        date={at?.date}
        slot={at?.slot}
      />

      <DataTable
        caption="Rooms"
        columns={columns}
        rows={rows}
        rowKey={(room) => room.id}
        onRowClick={(room) => navigate(`/rooms/${room.id}`)}
        rowLabel={(room) => `Open ${room.location}`}
        loading={query.isPending}
        error={query.error}
        onRetry={query.refetch}
        errorTitle="Couldn't load rooms"
        toolbar={counts && !nothingShown ? (
          <p className="text-small text-ink-muted">
            <span className="font-mono text-ink-strong">{counts.free}</span> free · <span className="font-mono text-ink-strong">{counts.busy}</span> busy · {plural(counts.total, 'room')} match
          </p>
        ) : null}
        empty={nothingShown
          ? { icon: 'clock', title: 'No slot to show right now', description: 'Choose a date and slot above to see rooms then.' }
          : { icon: 'search', title: status === ROOM_AVAILABILITY.FREE ? 'No free rooms match' : 'No rooms match', description: 'Try another slot, or clear the search and filters.' }}
      />
    </>
  )
}

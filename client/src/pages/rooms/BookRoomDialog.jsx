import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { useToast } from '../../hooks/useToast.js'
import { createRoomBooking, ROOM_TYPE_LABELS, roomFinderKeys, serverDateLabel } from '../../services/roomFinderService.js'
import { SLOTS } from '../../utils/timetable.js'

// Book a room of the GUC Room Finder (Sprint 3), from the Room Finder list and
// a room's page. Students and staff book one slot; coordinators may tick several
// slots of one date (each becomes its own booking, all or none). The server
// checks every rule again and its refusal is shown inside the dialog.
//
// open, onClose: visibility
// room: { id, location, type }
// rules: bookingRules from the server ({ multipleSlots, lastBookableDate, upcomingLimit })
// today: the server's date ('YYYY-MM-DD'), the earliest date to offer
// date, slot: what to prefill (the row's slot, or nothing)

const PURPOSE_MAX = 200

function BookRoomForm({ room, rules, today, date: initialDate, slot: initialSlot, onClose }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const multiple = rules.multipleSlots
  const [date, setDate] = useState(initialDate ?? today ?? '')
  const [slots, setSlots] = useState(initialSlot ? [Number(initialSlot)] : [])
  const [purpose, setPurpose] = useState('')
  const [errors, setErrors] = useState({})

  const book = useMutation({
    mutationFn: () => createRoomBooking({ roomId: room.id, date, slots: [...slots].sort((a, b) => a - b), purpose }),
    onSuccess: (bookings) => {
      const first = bookings[0]
      const slotText = bookings.length === 1 ? `slot ${first.slot} (${first.startTime}–${first.endTime})` : `slots ${bookings.map((b) => b.slot).join(', ')}`
      toast.success(bookings.length === 1 ? 'Room booked' : `${bookings.length} slots booked`, {
        description: `${room.location}, ${serverDateLabel(first.date, first.day)}, ${slotText}.`,
      })
      onClose()
    },
    onError: (error) => {
      // Someone may have just taken the room: say so and show the latest state.
      if (error.status === 409) toast.error("Couldn't book the room", { description: error.message })
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: roomFinderKeys.all }),
  })

  function validate() {
    const next = {}
    if (!date) next.date = 'Choose a date'
    else if (today && date < today) next.date = 'Choose today or a later date'
    else if (rules.lastBookableDate && date > rules.lastBookableDate) next.date = `You can book until ${rules.lastBookableDate}`
    if (!slots.length) next.slots = multiple ? 'Tick at least one slot' : 'Choose a slot'
    if (purpose.trim().length > PURPOSE_MAX) next.purpose = `Keep the purpose to ${PURPOSE_MAX} characters`
    setErrors(next)
    return Object.keys(next).length === 0
  }

  function submit(event) {
    event.preventDefault()
    if (validate()) book.mutate()
  }

  function toggleSlot(slot, checked) {
    setSlots((current) => (checked ? [...current, slot] : current.filter((s) => s !== slot)))
  }

  return (
    <Modal
      open
      onClose={onClose}
      busy={book.isPending}
      title={`Book ${room.location}`}
      description={[ROOM_TYPE_LABELS[room.type] ?? room.type, multiple ? 'You can book several slots of one day' : 'One slot per booking'].join(' · ')}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={book.isPending}>Cancel</Button>
          <Button variant="primary" type="submit" form="book-room-form" loading={book.isPending}>
            {multiple && slots.length > 1 ? `Book ${slots.length} slots` : 'Book room'}
          </Button>
        </>
      )}
    >
      <form id="book-room-form" className="flex flex-col gap-4" onSubmit={submit} noValidate>
        {book.error ? <Alert tone="danger" title="The room wasn't booked.">{book.error.message}</Alert> : null}
        <Field label="Date" required error={errors.date} help={rules.lastBookableDate ? `Up to ${rules.lastBookableDate}` : undefined}>
          {(props) => (
            <Input
              {...props}
              type="date"
              mono
              min={today ?? undefined}
              max={rules.lastBookableDate ?? undefined}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              onBlur={() => errors.date && validate()}
            />
          )}
        </Field>
        {multiple ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1.5 text-small font-medium text-ink-strong">Slots</legend>
            {SLOTS.map((s) => (
              <Checkbox key={s.slot} checked={slots.includes(s.slot)} onChange={(event) => toggleSlot(s.slot, event.target.checked)}>
                Slot {s.slot} · <span className="font-mono">{s.start}–{s.end}</span>
              </Checkbox>
            ))}
            {errors.slots ? <p className="text-small text-crimson-ink">{errors.slots}</p> : null}
          </fieldset>
        ) : (
          <Field label="Slot" required error={errors.slots}>
            {(props) => (
              <Select
                {...props}
                placeholder="Choose a slot"
                options={SLOTS.map((s) => ({ value: String(s.slot), label: `Slot ${s.slot} · ${s.start}–${s.end}` }))}
                value={slots[0] ? String(slots[0]) : ''}
                onChange={(event) => setSlots(event.target.value ? [Number(event.target.value)] : [])}
              />
            )}
          </Field>
        )}
        <Field label="Purpose" optional error={errors.purpose} help="Staff and coordinator bookings show it to others.">
          {(props) => <Textarea {...props} rows={3} maxLength={PURPOSE_MAX} value={purpose} onChange={(event) => setPurpose(event.target.value)} placeholder="For example CSEN 701 quiz" />}
        </Field>
      </form>
    </Modal>
  )
}

// Mounted only while open, so every opening starts from the row's slot.
export default function BookRoomDialog({ open, ...props }) {
  if (!open || !props.room || !props.rules?.canBook) return null
  return <BookRoomForm {...props} />
}

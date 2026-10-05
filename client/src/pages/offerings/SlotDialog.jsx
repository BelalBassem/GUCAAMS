import { useState } from 'react'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { plural } from '../../utils/formatters.js'
import { weeklyHours } from '../../utils/offerings.js'
import { DAYS, SESSION_TYPES, SESSION_TYPE_LABELS, SLOTS, slotsForHours } from '../../utils/timetable.js'

const FORM_ID = 'slot-form'
const DAY_OPTIONS = DAYS.map((day) => ({ value: day.key, label: day.label }))
const SLOT_OPTIONS = SLOTS.map((slot) => ({ value: slot.slot, label: `Slot ${slot.slot} · ${slot.start}–${slot.end}` }))
// Group numbers start with a letter for their type: L1, T7, P7.
const GROUP_LETTER = { [SESSION_TYPES.LECTURE]: 'L', [SESSION_TYPES.TUTORIAL]: 'T', [SESSION_TYPES.LAB]: 'P' }
const MAX_CAPACITY = 500

const emptyMeeting = (index) => ({ id: null, day: DAYS[index % DAYS.length].key, slot: SLOTS[0].slot, room: '' })

// A new group meets once for every slot its part of the course needs a week.
const meetingsFor = (course, type, current = []) => Array.from({ length: Math.max(1, slotsForHours(weeklyHours(course, type))) }, (_, index) => current[index] ?? emptyMeeting(index))

function validate(form, assigned) {
  const errors = {}
  const letter = GROUP_LETTER[form.type]
  if (!form.group.trim()) errors.group = `Enter the group number, for example ${letter}7.`
  else if (!new RegExp(`^${letter}[1-9]\\d?$`).test(form.group.trim())) errors.group = `A ${SESSION_TYPE_LABELS[form.type].toLowerCase()} group is the letter ${letter} and a number, for example ${letter}7.`
  const capacity = Number(form.capacity)
  if (form.capacity === '' || !Number.isInteger(capacity) || capacity < 1 || capacity > MAX_CAPACITY) errors.capacity = `Enter a whole number from 1 to ${MAX_CAPACITY}.`
  else if (capacity < assigned) errors.capacity = `Enter at least ${assigned}, the number of students already assigned to this group.`
  form.meetings.forEach((meeting, index) => {
    if (!meeting.room.trim()) errors[`room-${index}`] = 'Enter the room, for example C7.201.'
    const earlier = form.meetings.slice(0, index).some((other) => other.slot !== null && other.day === meeting.day && other.slot === meeting.slot)
    if (earlier) errors[`slot-${index}`] = 'This group already meets at that day and time.'
  })
  return errors
}

/**
 * Adds a lecture, tutorial or lab group, or changes one (reqs 22, 25). A group
 * meets once or more a week; each meeting has a day, a teaching slot and a
 * room. Mount it only while it is open, with a `key`, so it starts from the
 * group being edited.
 *
 * course: { code, name, lectureHours, tutorialHours, labHours }
 * slot: the group to edit, or null to add one
 * types: the session types that can be added (the parts the course has hours for)
 * saving: the request is running
 * error: the ApiError of a refused save; its fieldErrors show under the fields
 * onSave({ type, group, number, capacity, meetings: [{ id, day, slot, room }] }), onClose()
 */
export default function SlotDialog({ course, slot, types = Object.values(SESSION_TYPES), saving = false, error, onSave, onClose }) {
  const [form, setForm] = useState(() =>
    slot
      ? { type: slot.type, group: slot.group, capacity: String(slot.capacity), meetings: slot.meetings.map((meeting) => ({ ...meeting })) }
      : { type: types[0], group: '', capacity: '', meetings: meetingsFor(course, types[0]) },
  )
  const [touched, setTouched] = useState({})
  // Server messages apply to the values that were sent; changing a field drops its message.
  const [changedSinceSave, setChangedSinceSave] = useState({})
  const assigned = slot?.assigned ?? 0
  // A group that is already saved on the server; one still on the Add offering form is not.
  const saved = Boolean(slot?.id)
  const serverErrors = Object.fromEntries(Object.entries(error?.fieldErrors ?? {}).filter(([field]) => !changedSinceSave[field]))
  const localErrors = validate(form, assigned)
  const errorFor = (field) => (touched[field] ? localErrors[field] : undefined)
  const several = form.meetings.length > 1

  const update = (patch) => {
    setForm((current) => ({ ...current, ...patch }))
    setChangedSinceSave((current) => ({ ...current, ...Object.fromEntries(Object.keys(patch).map((field) => [field, true])) }))
  }
  const updateMeeting = (index, patch) => {
    setForm((current) => ({ ...current, meetings: current.meetings.map((meeting, at) => (at === index ? { ...meeting, ...patch } : meeting)) }))
    // A room clash depends on the day and time as well as the room.
    setChangedSinceSave((current) => ({ ...current, room: true }))
  }
  const touch = (field) => setTouched((current) => ({ ...current, [field]: true }))

  const submit = (event) => {
    event.preventDefault()
    setTouched({ group: true, capacity: true, ...Object.fromEntries(form.meetings.flatMap((_, index) => [`room-${index}`, `slot-${index}`]).map((field) => [field, true])) })
    if (Object.keys(localErrors).length) return
    setChangedSinceSave({})
    const group = form.group.trim()
    onSave({
      type: form.type,
      group,
      number: Number(group.slice(1)),
      capacity: Number(form.capacity),
      meetings: form.meetings.map((meeting) => ({ ...meeting, room: meeting.room.trim() })),
    })
  }

  const generalError = error && !Object.keys(error.fieldErrors ?? {}).length
  const typeLabel = SESSION_TYPE_LABELS[form.type].toLowerCase()

  return (
    <Modal
      open
      size={several ? 'lg' : 'md'}
      onClose={onClose}
      busy={saving}
      title={slot ? `Edit ${SESSION_TYPE_LABELS[slot.type]} ${slot.group}` : 'Add group'}
      description={`${course.code} ${course.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={FORM_ID} loading={saving}>
            {slot ? 'Save group' : 'Add group'}
          </Button>
        </>
      }
    >
      {generalError ? (
        <Alert tone="danger" title={slot ? "Couldn't save the group." : "Couldn't add the group."}>
          {error.message}
        </Alert>
      ) : null}
      <form id={FORM_ID} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Type" required help={slot ? "A group's type can't be changed. Delete it and add another instead." : undefined}>
            {(props) => (
              <Select
                {...props}
                options={types.map((type) => ({ value: type, label: SESSION_TYPE_LABELS[type] }))}
                value={form.type}
                disabled={Boolean(slot)}
                onChange={(event) => update({ type: event.target.value, meetings: meetingsFor(course, event.target.value, form.meetings) })}
              />
            )}
          </Field>
          <Field label="Group" required error={errorFor('group') ?? serverErrors.group} help="L for lectures, T for tutorials, P for labs.">
            {(props) => <Input {...props} mono placeholder={`${GROUP_LETTER[form.type]}7`} value={form.group} onChange={(event) => update({ group: event.target.value.toUpperCase() })} onBlur={() => touch('group')} />}
          </Field>
          <Field label="Maximum capacity" required error={errorFor('capacity')}>
            {(props) => <Input {...props} mono inputMode="numeric" placeholder="30" value={form.capacity} onChange={(event) => update({ capacity: event.target.value })} onBlur={() => touch('capacity')} />}
          </Field>
          {saved ? (
            <dl className="grid grid-cols-2 gap-4 rounded-md bg-surface-sunken px-3 py-2">
              <Detail label="Assigned" mono>
                {assigned}
              </Detail>
              <Detail label="Remaining" mono>
                {Math.max(0, (Number(form.capacity) || 0) - assigned)}
              </Detail>
            </dl>
          ) : null}
        </div>

        {form.meetings.map((meeting, index) => (
          <fieldset key={meeting.id ?? index} className="flex flex-col gap-2">
            {several ? <legend className="mb-2 text-small font-semibold text-ink-strong">Meeting {index + 1}</legend> : null}
            <div className={several ? 'grid gap-4 sm:grid-cols-3' : 'grid gap-4 sm:grid-cols-2'}>
              <Field label="Day" required>
                {(props) => <Select {...props} options={DAY_OPTIONS} value={meeting.day} onChange={(event) => updateMeeting(index, { day: event.target.value })} />}
              </Field>
              <Field label="Time" required error={errorFor(`slot-${index}`)}>
                {(props) => (
                  <Select
                    {...props}
                    // A meeting saved with other times keeps them until a teaching slot is picked.
                    options={meeting.slot === null ? [{ value: '', label: `${meeting.startTime}–${meeting.endTime} (not a teaching slot)` }, ...SLOT_OPTIONS] : SLOT_OPTIONS}
                    value={meeting.slot ?? ''}
                    onChange={(event) => updateMeeting(index, { slot: event.target.value === '' ? null : Number(event.target.value) })}
                    onBlur={() => touch(`slot-${index}`)}
                  />
                )}
              </Field>
              <Field label="Room" required error={errorFor(`room-${index}`) ?? (index === 0 ? serverErrors.room : undefined)} className={several ? undefined : 'sm:col-span-2'}>
                {(props) => <Input {...props} mono placeholder="C7.201" value={meeting.room} onChange={(event) => updateMeeting(index, { room: event.target.value })} onBlur={() => touch(`room-${index}`)} />}
              </Field>
            </div>
          </fieldset>
        ))}
      </form>
      <p className="text-caption text-ink-muted">
        {saved
          ? "Assigned and remaining are calculated by the system and can't be edited."
          : `A ${typeLabel} group of ${course.code} meets for ${plural(form.meetings.length, 'slot')} a week, from the course's ${plural(weeklyHours(course, form.type), `weekly ${typeLabel} hour`)}.`}
      </p>
    </Modal>
  )
}

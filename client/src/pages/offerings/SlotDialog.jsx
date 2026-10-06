import { useState } from 'react'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { weeklyHours } from '../../utils/offerings.js'
import { DAYS, SESSION_TYPES, SESSION_TYPE_LABELS, SLOTS, WEEK_PATTERNS, WEEK_PATTERN_LABELS, sessionsForHours, sessionsText } from '../../utils/timetable.js'
import InstructorsField from './InstructorsField.jsx'

const FORM_ID = 'slot-form'
const DAY_OPTIONS = DAYS.map((day) => ({ value: day.key, label: day.label }))
const SLOT_OPTIONS = SLOTS.map((slot) => ({ value: slot.slot, label: `Slot ${slot.slot} · ${slot.start}–${slot.end}` }))
const WEEK_OPTIONS = Object.values(WEEK_PATTERNS).map((pattern) => ({ value: pattern, label: WEEK_PATTERN_LABELS[pattern] }))
// Group numbers start with a letter for their type: L1, T7, P7.
const GROUP_LETTER = { [SESSION_TYPES.LECTURE]: 'L', [SESSION_TYPES.TUTORIAL]: 'T', [SESSION_TYPES.LAB]: 'P' }
const MAX_CAPACITY = 500

let nextKey = 0
const newMeeting = (index, weekPattern = WEEK_PATTERNS.EVERY_WEEK) => ({ key: `new-${++nextKey}`, id: null, day: DAYS[index % DAYS.length].key, slot: SLOTS[0].slot, weekPattern, room: '' })

// A new group starts with the sessions its part of the course needs: one every
// week for each two weekly hours, and one every other week for an odd hour.
function meetingsFor(course, type) {
  const { weekly, alternating } = sessionsForHours(weeklyHours(course, type))
  return [...Array.from({ length: weekly }, (_, index) => newMeeting(index)), ...Array.from({ length: alternating }, (_, index) => newMeeting(weekly + index, WEEK_PATTERNS.ODD_WEEKS))]
}

// Two meetings clash when they share a day and slot in a week both are held in.
const sameWeeks = (a, b) => a === b || a === WEEK_PATTERNS.EVERY_WEEK || b === WEEK_PATTERNS.EVERY_WEEK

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
    if (meeting.slot === null) errors[`slot-${index}`] = 'Choose one of the five teaching slots.'
    else if (form.meetings.slice(0, index).some((other) => other.day === meeting.day && other.slot === meeting.slot && sameWeeks(other.weekPattern, meeting.weekPattern))) {
      errors[`slot-${index}`] = 'This group already meets at that day and time.'
    }
  })
  return errors
}

/**
 * Adds a lecture, tutorial or lab group, or changes one (reqs 22, 25). A group
 * has its own instructors and meets once or more; each meeting has a day, a
 * teaching slot, the weeks it is held in and a room. Mount it only while it is
 * open, with a `key`, so it starts from the group being edited.
 *
 * course: { code, name, lectureHours, tutorialHours, labHours }
 * slot: the group to edit, or null to add one
 * types: the session types that can be added (the parts the course has hours for)
 * defaultInstructors: [fullName] a new group starts with (the offering's)
 * capacityOnly: why everything but the capacity is fixed (the offering is
 *   published, or has students), or undefined
 * saving: the request is running
 * error: the ApiError of a refused save; its fieldErrors show under the fields
 * onSave({ type, group, number, capacity, instructors, meetings: [{ id, day, slot, weekPattern, room }] }), onClose()
 */
export default function SlotDialog({ course, slot, types = Object.values(SESSION_TYPES), defaultInstructors = [], capacityOnly, saving = false, error, onSave, onClose }) {
  const [form, setForm] = useState(() =>
    slot
      ? { type: slot.type, group: slot.group, capacity: String(slot.capacity), instructors: slot.instructors, meetings: slot.meetings.map((meeting, index) => ({ ...meeting, key: meeting.id ?? `kept-${index}` })) }
      : { type: types[0], group: '', capacity: '', instructors: defaultInstructors, meetings: meetingsFor(course, types[0]) },
  )
  const [touched, setTouched] = useState({})
  // Server messages apply to the values that were sent; changing a field drops its message.
  const [changedSinceSave, setChangedSinceSave] = useState({})
  const assigned = slot?.assigned ?? 0
  // A group that is already saved on the server; one still on the Add offering form is not.
  const saved = Boolean(slot?.id)
  const fixed = Boolean(capacityOnly)
  const serverErrors = Object.fromEntries(Object.entries(error?.fieldErrors ?? {}).filter(([field]) => !changedSinceSave[field]))
  const localErrors = validate(form, assigned)
  const errorFor = (field) => (touched[field] ? localErrors[field] : undefined)
  const hours = weeklyHours(course, form.type)
  const typeLabel = SESSION_TYPE_LABELS[form.type].toLowerCase()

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
    // With only the capacity open, problems in the fixed fields can't be corrected here.
    if (fixed ? localErrors.capacity : Object.keys(localErrors).length) return
    setChangedSinceSave({})
    const group = form.group.trim()
    onSave({
      type: form.type,
      group,
      number: Number(group.slice(1)),
      capacity: Number(form.capacity),
      instructors: form.instructors,
      instructorEmails: slot?.instructorEmails ?? {},
      meetings: form.meetings.map(({ key: _key, ...meeting }) => ({ ...meeting, room: meeting.room.trim() })),
    })
  }

  const generalError = error && !Object.keys(error.fieldErrors ?? {}).length

  return (
    <Modal
      open
      size="lg"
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
      {fixed ? (
        <Alert tone="locked" title="Only the capacity can be changed.">
          {capacityOnly}
        </Alert>
      ) : null}
      <form id={FORM_ID} noValidate onSubmit={submit} className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Type" required help={slot && !fixed ? "A group's type can't be changed. Delete it and add another instead." : undefined}>
            {(props) => (
              <Select
                {...props}
                options={(slot ? [slot.type] : types).map((type) => ({ value: type, label: SESSION_TYPE_LABELS[type] }))}
                value={form.type}
                disabled={Boolean(slot)}
                onChange={(event) => update({ type: event.target.value, meetings: meetingsFor(course, event.target.value) })}
              />
            )}
          </Field>
          <Field label="Group" required error={errorFor('group') ?? serverErrors.group} help={fixed ? undefined : 'L for lectures, T for tutorials, P for labs.'}>
            {(props) => (
              <Input {...props} mono disabled={fixed} placeholder={`${GROUP_LETTER[form.type]}7`} value={form.group} onChange={(event) => update({ group: event.target.value.toUpperCase() })} onBlur={() => touch('group')} />
            )}
          </Field>
          <Field label="Maximum capacity" required error={errorFor('capacity') ?? serverErrors.capacity}>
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

        {fixed ? null : (
          <>
            <InstructorsField
              label="Group instructors"
              help="Who teaches this group. It can't be published without at least one."
              value={form.instructors}
              onChange={(instructors) => update({ instructors })}
            />

            <section className="flex flex-col gap-3" aria-label="Meetings">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="flex flex-col gap-0.5">
                  <h3 className="text-small font-semibold text-ink-strong">Meetings</h3>
                  <p className="text-caption text-ink-muted">
                    A {typeLabel} group of {course.code} needs {sessionsText(hours)}, from the course's {hours} weekly {typeLabel} {hours === 1 ? 'hour' : 'hours'}.
                  </p>
                </div>
                <Button size="sm" icon="plus" onClick={() => update({ meetings: [...form.meetings, newMeeting(form.meetings.length)] })}>
                  Add meeting
                </Button>
              </div>
              {form.meetings.map((meeting, index) => (
                <fieldset key={meeting.key} className="grid gap-3 rounded-md border border-line p-3 sm:grid-cols-[1fr_1.3fr_1fr_1fr_auto]">
                  <legend className="sr-only">Meeting {index + 1}</legend>
                  <Field label="Day" required>
                    {(props) => <Select {...props} options={DAY_OPTIONS} value={meeting.day} onChange={(event) => updateMeeting(index, { day: event.target.value })} />}
                  </Field>
                  <Field label="Time" required error={errorFor(`slot-${index}`)}>
                    {(props) => (
                      <Select
                        {...props}
                        // A meeting saved before slots existed has to be moved onto one.
                        placeholder={meeting.slot === null ? (meeting.startTime ? `${meeting.startTime}–${meeting.endTime}, choose a slot` : 'Choose a slot') : undefined}
                        options={SLOT_OPTIONS}
                        value={meeting.slot ?? ''}
                        onChange={(event) => updateMeeting(index, { slot: event.target.value === '' ? null : Number(event.target.value) })}
                        onBlur={() => touch(`slot-${index}`)}
                      />
                    )}
                  </Field>
                  <Field label="Weeks" required>
                    {(props) => <Select {...props} options={WEEK_OPTIONS} value={meeting.weekPattern} onChange={(event) => updateMeeting(index, { weekPattern: event.target.value })} />}
                  </Field>
                  <Field label="Room" required error={errorFor(`room-${index}`) ?? (index === 0 ? serverErrors.room : undefined)}>
                    {(props) => <Input {...props} mono placeholder="C7.201" value={meeting.room} onChange={(event) => updateMeeting(index, { room: event.target.value })} onBlur={() => touch(`room-${index}`)} />}
                  </Field>
                  <Button
                    className="sm:mt-6.5"
                    variant="ghost"
                    icon="trash"
                    iconOnly
                    aria-label={`Remove meeting ${index + 1}`}
                    onClick={() => update({ meetings: form.meetings.filter((_, at) => at !== index) })}
                  />
                </fieldset>
              ))}
              {form.meetings.length ? null : <p className="text-small text-ink-muted">No meetings yet. The offering can't be published until this group has its sessions.</p>}
            </section>
          </>
        )}
      </form>
      {saved ? <p className="text-caption text-ink-muted">Assigned and remaining are calculated by the system and can't be edited.</p> : null}
    </Modal>
  )
}

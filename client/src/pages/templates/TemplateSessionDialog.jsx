import { useState } from 'react'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { sessionsOverlap } from '../../utils/templates.js'
import { DAYS, SESSION_TYPE_LABELS, SLOTS, WEEK_PATTERNS, WEEK_PATTERN_LABELS, dayLabel, isAlternating } from '../../utils/timetable.js'

const FORM_ID = 'template-session-form'
const { EVERY_WEEK, ODD_WEEKS, EVEN_WEEKS } = WEEK_PATTERNS

const instructorKey = (instructor) => String(instructor.userId ?? instructor.name)
const sessionName = (session) => `${session.code} ${SESSION_TYPE_LABELS[session.type]}`

/**
 * One session of a generated schedule: when and where it is held and who
 * teaches it, with a way to move it or change its room or instructor. Mount it
 * only while it is open.
 *
 * session: the session
 * lockedReason: why it can't be changed here (it belongs to another schedule, or the term is
 *   not the active one); the dialog then only shows the details
 * others: the other sessions of the same students, which it must not overlap
 * slots: [{ slot, start, end }] the slot times; defaults to SLOTS
 * rooms: [{ id, location }] of the session's type
 * instructors: [{ userId, name, email, instructorType }] who may teach it, from the offering's roster
 * onApply(session), onClose()
 */
export default function TemplateSessionDialog({ session, lockedReason, others = [], slots = SLOTS, rooms = [], instructors = [], onApply, onClose }) {
  const [values, setValues] = useState({ day: session.day, slot: session.slot, weekPattern: session.weekPattern, roomId: session.roomId, instructor: instructorKey(session.instructor) })
  const weekly = session.weekPattern === EVERY_WEEK
  // The current instructor stays selectable after leaving the roster.
  const choices = instructors.some((item) => instructorKey(item) === instructorKey(session.instructor)) ? instructors : [session.instructor, ...instructors]
  const time = slots.find((slot) => slot.slot === session.slot)
  const next = { ...session, day: values.day, slot: Number(values.slot), weekPattern: values.weekPattern }
  const taken = others.find((other) => sessionsOverlap(other, next))
  const set = (patch) => setValues((current) => ({ ...current, ...patch }))

  const submit = (event) => {
    event.preventDefault()
    if (taken) return
    const room = rooms.find((item) => item.id === values.roomId)
    onApply({ ...next, roomId: values.roomId, room: room?.location ?? session.room, instructor: choices.find((item) => instructorKey(item) === values.instructor) })
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${sessionName(session)} ${session.group}`}
      description={session.name || undefined}
      footer={
        lockedReason ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form={FORM_ID} disabledReason={taken ? 'Pick a free day, slot or week first' : undefined}>
              Apply
            </Button>
          </>
        )
      }
    >
      {lockedReason ? (
        <>
          <dl className="grid grid-cols-2 gap-4">
            <Detail label="Day and time">
              {dayLabel(session.day)}{' '}
              <span className="font-mono">
                {time ? `${time.start}–${time.end}` : `Slot ${session.slot}`}
                {isAlternating(session) ? ` · ${WEEK_PATTERN_LABELS[session.weekPattern].toLowerCase()}` : ''}
              </span>
            </Detail>
            <Detail label="Room" mono>
              {session.room}
            </Detail>
            <Detail label="Instructor" className="col-span-2">
              {session.instructor.name}
            </Detail>
          </dl>
          <p className="text-small text-ink-muted">{lockedReason}</p>
        </>
      ) : (
        <form id={FORM_ID} noValidate onSubmit={submit} className="flex flex-col gap-4">
          {taken ? (
            <Alert tone="danger" title="These students are busy then.">
              {sessionName(taken)} {taken.group} is on {dayLabel(taken.day)}, slot {taken.slot}
              {taken.weekPattern === EVERY_WEEK ? '' : `, ${WEEK_PATTERN_LABELS[taken.weekPattern].toLowerCase()}`}. Pick another day, slot or week.
            </Alert>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Day">{(props) => <Select {...props} value={values.day} options={DAYS.map((day) => ({ value: day.key, label: day.label }))} onChange={(event) => set({ day: event.target.value })} />}</Field>
            <Field label="Slot">
              {(props) => <Select {...props} value={values.slot} options={slots.map((slot) => ({ value: slot.slot, label: `${slot.slot} · ${slot.start}` }))} onChange={(event) => set({ slot: event.target.value })} />}
            </Field>
            <Field label="Weeks" help={weekly ? "Set by the course's hours." : undefined}>
              {(props) => (
                <Select
                  {...props}
                  value={values.weekPattern}
                  disabled={weekly}
                  options={(weekly ? [EVERY_WEEK] : [ODD_WEEKS, EVEN_WEEKS]).map((pattern) => ({ value: pattern, label: WEEK_PATTERN_LABELS[pattern] }))}
                  onChange={(event) => set({ weekPattern: event.target.value })}
                />
              )}
            </Field>
          </div>
          <Field label="Room" help={`A ${SESSION_TYPE_LABELS[session.type].toLowerCase()} room. The server refuses one that is already in use then.`}>
            {(props) => <Select {...props} value={values.roomId} options={rooms.map((room) => ({ value: room.id, label: room.location }))} onChange={(event) => set({ roomId: event.target.value })} />}
          </Field>
          <Field
            label="Instructor"
            help={`From the offering's roster, in the ${session.instructor.instructorType} category.`}
          >
            {(props) => (
              <Select
                {...props}
                value={values.instructor}
                disabled={choices.length < 2}
                options={choices.map((item) => ({ value: instructorKey(item), label: item.email ? `${item.name} · ${item.email}` : item.name }))}
                onChange={(event) => set({ instructor: event.target.value })}
              />
            )}
          </Field>
        </form>
      )}
    </Modal>
  )
}

import { useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { slotMeetings, slotOptionLabel } from '../../utils/templates.js'
import { SESSION_TYPE_LABELS } from '../../utils/timetable.js'

/**
 * One group placed on a template: when and where it meets, a way to switch to
 * another group of the same course, and a way to take it out. Mount it only
 * while it is open.
 *
 * slot: the placed group
 * alternatives: every group of the same course and type, this one included
 * readOnly: the template is published and not being edited, so it only shows the details
 * onSwitch(slot), onRemove(), onClose()
 */
export default function TemplateSessionDialog({ slot, alternatives, readOnly = false, onSwitch, onRemove, onClose }) {
  const [chosenId, setChosenId] = useState(slot.id)
  const title = `${slot.code} ${SESSION_TYPE_LABELS[slot.type]} ${slot.group}`

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={slot.name}
      footer={
        readOnly ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button variant="danger-quiet" icon="trash" className="mr-auto" onClick={onRemove}>
              Remove from template
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabledReason={chosenId === slot.id ? 'Choose a different group first' : undefined} onClick={() => onSwitch(alternatives.find((other) => other.id === chosenId))}>
              Switch group
            </Button>
          </>
        )
      }
    >
      <dl className="grid grid-cols-3 gap-4">
        <Detail label={slot.meetings.length > 1 ? 'Meetings' : 'Day, time and room'} className="col-span-2">
          {slotMeetings(slot).map((meeting) => (
            <span key={meeting} className="block">
              {meeting}
            </span>
          ))}
        </Detail>
        <Detail label="Seats remaining" mono>
          {Math.max(0, slot.remaining)}
        </Detail>
        <Detail label={slot.instructors.length > 1 ? 'Instructors' : 'Instructor'} className="col-span-3">
          {slot.instructors.join(', ') || 'Not set'}
        </Detail>
      </dl>
      {readOnly ? null : (
        <Field
          label={`${SESSION_TYPE_LABELS[slot.type]} group`}
          help={alternatives.length > 1 ? "Choosing another group moves this course's sessions to that group's days, times and rooms." : 'This course has only one group of this type.'}
        >
          {(props) => <Select {...props} value={chosenId} disabled={alternatives.length < 2} options={alternatives.map((other) => ({ value: other.id, label: slotOptionLabel(other) }))} onChange={(event) => setChosenId(event.target.value)} />}
        </Field>
      )}
    </Modal>
  )
}

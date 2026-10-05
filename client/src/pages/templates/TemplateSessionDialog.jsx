import { useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import { formatTimeRange } from '../../utils/formatters.js'
import { slotOptionLabel } from '../../utils/templates.js'
import { SESSION_TYPE_LABELS, dayLabel, slotTimes } from '../../utils/timetable.js'

/**
 * One session of a template: where it is, a way to switch it to another group
 * of the same course, and a way to take it out. Mount it only while it is open.
 *
 * session: the placed session
 * alternatives: every slot of the same course and type, this one included
 * onSwitch(slot), onRemove(), onClose()
 */
export default function TemplateSessionDialog({ session, alternatives, onSwitch, onRemove, onClose }) {
  const [chosenId, setChosenId] = useState(session.id)
  const times = slotTimes(session.slot)
  const title = `${session.code} ${SESSION_TYPE_LABELS[session.type]} ${session.group}`

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={session.name}
      footer={
        <>
          <Button variant="danger-quiet" icon="trash" className="mr-auto" onClick={onRemove}>
            Remove from template
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabledReason={chosenId === session.id ? 'Choose a different group first' : undefined} onClick={() => onSwitch(alternatives.find((slot) => slot.id === chosenId))}>
            Switch group
          </Button>
        </>
      }
    >
      <dl className="grid grid-cols-3 gap-4">
        <Detail label="Day and time">
          {dayLabel(session.day)}, <span className="font-mono">{formatTimeRange(times.start, times.end)}</span>
        </Detail>
        <Detail label="Room" mono>
          {session.room}
        </Detail>
        <Detail label="Seats remaining" mono>
          {Math.max(0, session.remaining)}
        </Detail>
      </dl>
      <Field label={`${SESSION_TYPE_LABELS[session.type]} group`} help={alternatives.length > 1 ? 'Choosing another group moves this session to that group\'s day, time and room.' : 'This course has only one group of this type.'}>
        {(props) => <Select {...props} value={chosenId} disabled={alternatives.length < 2} options={alternatives.map((slot) => ({ value: slot.id, label: slotOptionLabel(slot) }))} onChange={(event) => setChosenId(event.target.value)} />}
      </Field>
    </Modal>
  )
}

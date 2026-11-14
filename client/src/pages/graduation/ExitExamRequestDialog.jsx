import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { requestExitExam } from '../../services/graduationPlanService.js'
import { EXIT_EXAM_REASON_TYPES } from '../../utils/statuses.js'

const MIN_REASON_LENGTH = 10
const MAX_REASON_LENGTH = 1000

// Req 108: the assigned Advisor asks for an exit exam for the student's single
// remaining failed course. The server checks eligibility again.
export default function ExitExamRequestDialog({ studentId, course, reasonTypes = [], onClose, onSuccess }) {
  const formId = useId()
  const [reasonType, setReasonType] = useState('')
  const [reason, setReason] = useState('')
  const [attempted, setAttempted] = useState(false)
  const explanation = reason.trim()
  const typeOptions = EXIT_EXAM_REASON_TYPES.filter((type) => !reasonTypes.length || reasonTypes.includes(type.value))
  const typeError = reasonType ? null : 'Choose why the exam is needed.'
  const reasonError = explanation.length < MIN_REASON_LENGTH ? `Enter at least ${MIN_REASON_LENGTH} characters.` : null
  const mutation = useMutation({
    mutationFn: () => requestExitExam({ studentId, courseId: course.courseId, reasonType, explanation }),
    onSuccess,
  })

  function submit(event) {
    event.preventDefault()
    setAttempted(true)
    if (!typeError && !reasonError && !mutation.isPending) mutation.mutate()
  }

  return (
    <Modal
      open
      title="Request an exit exam"
      description={`${course.code} ${course.name}`}
      busy={mutation.isPending}
      onClose={onClose}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>Cancel</Button>
          <Button variant="primary" type="submit" form={formId} loading={mutation.isPending}>Send request</Button>
        </>
      )}
    >
      <form id={formId} className="space-y-4" onSubmit={submit} noValidate>
        {mutation.error ? <Alert tone="danger" title="Couldn't send the request">{mutation.error.message}</Alert> : null}
        <Field label="Reason type" required error={attempted ? typeError : null}>
          {(props) => (
            <Select
              {...props}
              value={reasonType}
              placeholder="Choose a reason"
              options={typeOptions}
              disabled={mutation.isPending}
              onChange={(event) => { setReasonType(event.target.value); mutation.reset() }}
            />
          )}
        </Field>
        <Field label="Explanation" required error={attempted ? reasonError : null} help="Explain why the course cannot be placed before graduation. The coordinator reads this.">
          {(props) => (
            <Textarea
              {...props}
              required
              value={reason}
              maxLength={MAX_REASON_LENGTH}
              disabled={mutation.isPending}
              onChange={(event) => { setReason(event.target.value); mutation.reset() }}
            />
          )}
        </Field>
      </form>
    </Modal>
  )
}

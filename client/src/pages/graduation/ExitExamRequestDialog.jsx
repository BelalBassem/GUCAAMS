import { useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { requestExitExam } from '../../services/graduationPlanService.js'

const MIN_REASON_LENGTH = 10
const MAX_REASON_LENGTH = 1000

export default function ExitExamRequestDialog({ planId, course, onClose, onSuccess }) {
  const formId = useId()
  const [reason, setReason] = useState('')
  const [attempted, setAttempted] = useState(false)
  const explanation = reason.trim()
  const reasonError = explanation.length < MIN_REASON_LENGTH ? `Enter at least ${MIN_REASON_LENGTH} characters.` : null
  const mutation = useMutation({
    mutationFn: () => requestExitExam(planId, { courseId: course.courseId, reason: explanation }),
    onSuccess,
  })
  const fieldError = (attempted && reasonError) || mutation.error?.fieldErrors?.reason

  function submit(event) {
    event.preventDefault()
    setAttempted(true)
    if (!reasonError && !mutation.isPending) mutation.mutate()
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
        {mutation.error && !fieldError ? <Alert tone="danger" title="Couldn't send the request">{mutation.error.message}</Alert> : null}
        <Field label="Reason" required error={fieldError} help="Explain why the course cannot be placed before graduation.">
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

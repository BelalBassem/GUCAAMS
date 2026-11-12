import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createRemovalRequest } from '../services/mandatoryRemovalService.js'
import Modal from './ui/Modal.jsx'
import Field from './ui/Field.jsx'
import Textarea from './ui/Textarea.jsx'
import Button from './ui/Button.jsx'
import Alert from './ui/Alert.jsx'

export default function MandatoryRemovalDialog({ course, draftId, termName, onClose }) {
  const [reason, setReason] = useState('')
  const [touched, setTouched] = useState(false)
  const client = useQueryClient()
  const mutation = useMutation({
    mutationFn: () => createRemovalRequest({ draftId, courseId: course.courseId ?? course.id, reason: reason.trim() }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['draft-removal-requests', draftId] })
      onClose()
    },
    onError: () => client.invalidateQueries({ queryKey: ['draft-removal-requests', draftId] }),
  })
  const error = !reason.trim() ? 'Enter a reason for the Coordinator.' : reason.trim().length > 1000 ? 'Use at most 1,000 characters.' : null
  return (
    <Modal
      open
      onClose={onClose}
      busy={mutation.isPending}
      title="Request exemption for this term"
      description={`${course.code} · ${course.name} · ${termName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={mutation.isPending}
            onClick={() => {
              setTouched(true)
              if (!error) mutation.mutate()
            }}
          >
            Send request
          </Button>
        </>
      }
    >
      <p className="text-small text-ink-muted">
        Ask to exclude this course from scheduling for {termName}. Until the Coordinator approves, the mandatory-course check still applies. Approval removes any selected meetings, hides the course from scheduling choices and prevents selecting it for this term. The course remains mandatory and will appear again in later terms unless completed.
      </p>
      <Field label="Reason" required error={touched ? error : null} help={`${reason.length} / 1,000 characters`}>
        {(props) => (
          <Textarea
            {...props}
            autoFocus
            rows={4}
            maxLength={1000}
            value={reason}
            disabled={mutation.isPending}
            onBlur={() => setTouched(true)}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
      {mutation.error ? (
        <Alert tone="danger" title="Request not sent">
          {mutation.error.message}
        </Alert>
      ) : null}
    </Modal>
  )
}

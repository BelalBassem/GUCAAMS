import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Checkbox from '../../components/ui/Checkbox.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Icon from '../../components/ui/Icon.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Textarea from '../../components/ui/Textarea.jsx'
import { LOST_FOUND_KEY } from '../../hooks/useLostFoundAccess.js'
import { useToast } from '../../hooks/useToast.js'
import { acceptClaim, rejectClaim } from '../../services/lostFoundService.js'
import { formatDateTime, plural } from '../../utils/formatters.js'
import { ACCEPT_CHECKLIST, CLAIM_DECISIONS, DECISION_NOTE_LIMIT, buildingLabel } from '../../utils/lostFound.js'

// Accept or reject one pending claim (POST /lost-found/staff/claims/:id/accept
// | reject). Accepting hands the item over for good, so the worker first
// confirms the student is here, owns the item and is receiving it now. Nothing
// is shown as claimed until the server answers: it changes the item and claim
// together and rejects the item's other pending claims.
//
// decision: 'accept' | 'reject'; claim: a staffClaim; onClose()
export default function ClaimDecisionDialog({ decision, claim, onClose }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [checked, setChecked] = useState({})
  const [note, setNote] = useState('')
  const accepting = decision === CLAIM_DECISIONS.ACCEPT
  const allChecked = ACCEPT_CHECKLIST.every((step) => checked[step.key])
  const noteTooLong = note.trim().length > DECISION_NOTE_LIMIT
  const reference = claim.item?.inventoryReference
  const studentName = claim.student.fullName ?? 'the student'

  const mutation = useMutation({
    mutationFn: () => (accepting ? acceptClaim(claim.id, note.trim()) : rejectClaim(claim.id, note.trim())),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: [LOST_FOUND_KEY] })
      if (accepting) {
        const others = result.resolvedClaims.length
        toast.success(`${reference ?? 'Item'} handed over to ${studentName}`, {
          description: others ? `${plural(others, 'other pending claim')} on this item ${others === 1 ? 'was' : 'were'} rejected automatically.` : 'The item is no longer listed for students.',
        })
      } else {
        toast.success('Claim rejected', { description: 'The item stays listed, and other students can still request it.' })
      }
      onClose()
    },
    // The claim may have been decided meanwhile, or this account no longer runs
    // the room: refresh the lists and what this account may do.
    onError: () => queryClient.invalidateQueries({ queryKey: [LOST_FOUND_KEY] }),
  })

  const close = () => {
    if (!mutation.isPending) onClose()
  }
  const disabledReason = noteTooLong
    ? `Shorten the note to ${DECISION_NOTE_LIMIT} characters.`
    : accepting && !allChecked
      ? 'Confirm all three checks first.'
      : undefined

  return (
    <Modal
      open
      onClose={close}
      busy={mutation.isPending}
      title={accepting ? `Hand ${reference ?? 'this item'} over to ${studentName}?` : `Reject ${studentName}'s claim?`}
      description={
        accepting
          ? 'Accept only while the student is with you. The item becomes Claimed and leaves the student listings for good.'
          : 'The item stays Found and listed. The student can request it again later.'
      }
      icon={accepting ? null : <Icon name="x-circle" size={20} className="mt-0.5 shrink-0 text-crimson-600" />}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            variant={accepting ? 'primary' : 'danger'}
            icon={accepting ? 'check' : 'x'}
            loading={mutation.isPending}
            disabledReason={disabledReason}
            onClick={() => mutation.mutate()}
          >
            {accepting ? 'Accept and hand over' : 'Reject claim'}
          </Button>
        </>
      }
    >
      <dl className="grid gap-4 rounded-md bg-surface-sunken px-4 py-3 sm:grid-cols-2">
        <Detail label="Claimant">
          {studentName}
          {claim.student.studentId ? <span className="ml-2 font-mono text-small text-ink-muted">{claim.student.studentId}</span> : null}
        </Detail>
        <Detail label="Email">{claim.student.email ?? '—'}</Detail>
        <Detail label="Item">
          {reference ? <span className="mr-2 font-mono">{reference}</span> : null}
          {claim.item?.name}
        </Detail>
        <Detail label="Requested">{formatDateTime(claim.requestedAt, '—')}</Detail>
      </dl>

      {accepting ? (
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-2 text-small font-medium text-ink-strong">Before accepting, confirm in the {buildingLabel(claim.building)} room:</legend>
          {ACCEPT_CHECKLIST.map((step) => (
            <Checkbox key={step.key} checked={Boolean(checked[step.key])} onChange={(event) => setChecked((current) => ({ ...current, [step.key]: event.target.checked }))} disabled={mutation.isPending}>
              {step.label}
            </Checkbox>
          ))}
        </fieldset>
      ) : null}

      <Field
        label="Note"
        optional
        error={noteTooLong ? `Use at most ${DECISION_NOTE_LIMIT} characters.` : undefined}
        help={accepting ? 'The student sees this note with their claim. For example, how ownership was verified.' : 'The student sees this note with their claim.'}
      >
        {(props) => <Textarea {...props} rows={2} value={note} maxLength={DECISION_NOTE_LIMIT} onChange={(event) => setNote(event.target.value)} disabled={mutation.isPending} />}
      </Field>

      {mutation.error ? (
        <Alert tone="danger" title={accepting ? 'The claim was not accepted.' : 'The claim was not rejected.'}>
          {mutation.error.message}
        </Alert>
      ) : null}
    </Modal>
  )
}

import { useState } from 'react'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Modal from '../../components/ui/Modal.jsx'
import InstructorsField from './InstructorsField.jsx'

const FORM_ID = 'offering-edit-form'

/**
 * Changes an offering's instructor roster (req 25). Mount it only while it is
 * open, so it starts from the offering's current roster.
 *
 * offering, accounts (the accounts that can teach), loadingAccounts,
 * saving, error (ApiError of a refused save), onSave({ instructors }), onClose()
 */
export default function OfferingEditDialog({ offering, accounts, loadingAccounts, saving, error, onSave, onClose }) {
  const [instructors, setInstructors] = useState(offering.instructors)
  // The roster the last save sent: the server's refusal is about that one only.
  const [sent, setSent] = useState(null)
  const missing = instructors.length ? undefined : 'Add at least one instructor.'
  const refused = sent === instructors ? error : null

  const submit = (event) => {
    event.preventDefault()
    if (missing) return
    setSent(instructors)
    onSave({ instructors })
  }

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      busy={saving}
      title="Edit instructors"
      description={`${offering.course.code} ${offering.course.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={FORM_ID} loading={saving}>
            Save instructors
          </Button>
        </>
      }
    >
      {refused && !refused.fieldErrors?.instructors ? (
        <Alert tone="danger" title="Couldn't save the instructors.">
          {refused.message}
        </Alert>
      ) : null}
      <form id={FORM_ID} noValidate onSubmit={submit} className="flex flex-col gap-5">
        <InstructorsField value={instructors} onChange={setInstructors} accounts={accounts} loading={loadingAccounts} error={missing ?? refused?.fieldErrors?.instructors} />
      </form>
    </Modal>
  )
}

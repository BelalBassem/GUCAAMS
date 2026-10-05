import { useState } from 'react'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Modal from '../../components/ui/Modal.jsx'
import EligibleGroupsField from './EligibleGroupsField.jsx'
import InstructorsField from './InstructorsField.jsx'

const FORM_ID = 'offering-edit-form'

/**
 * Changes an offering's instructors and eligible groups (req 25). Mount it
 * only while it is open, so it starts from the offering's current values.
 *
 * offering, majors (every major; the rows of the eligible-groups grid),
 * saving, error (ApiError of a refused save), onSave(values), onClose()
 */
export default function OfferingEditDialog({ offering, majors, saving, error, onSave, onClose }) {
  const [instructors, setInstructors] = useState(offering.instructors)
  const [eligibleGroups, setEligibleGroups] = useState(offering.eligibleGroups)
  const [submitted, setSubmitted] = useState(false)
  const errors = {
    instructors: instructors.length ? undefined : 'Add at least one instructor.',
    eligibleGroups: eligibleGroups.length ? undefined : 'Tick at least one major and semester that may take this offering.',
  }

  const submit = (event) => {
    event.preventDefault()
    setSubmitted(true)
    if (errors.instructors || errors.eligibleGroups) return
    onSave({ instructors, eligibleGroups })
  }

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      busy={saving}
      title="Edit offering"
      description={`${offering.course.code} ${offering.course.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form={FORM_ID} loading={saving}>
            Save offering
          </Button>
        </>
      }
    >
      {error ? (
        <Alert tone="danger" title="Couldn't save the offering.">
          {error.message}
        </Alert>
      ) : null}
      <form id={FORM_ID} noValidate onSubmit={submit} className="flex flex-col gap-5">
        <InstructorsField value={instructors} onChange={setInstructors} error={submitted || !instructors.length ? errors.instructors : undefined} />
        <EligibleGroupsField majors={majors} value={eligibleGroups} onChange={setEligibleGroups} error={submitted || !eligibleGroups.length ? errors.eligibleGroups : undefined} />
      </form>
    </Modal>
  )
}

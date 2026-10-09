import Field from '../../components/ui/Field.jsx'
import Select from '../../components/ui/Select.jsx'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getMajors } from '../../services/courseService.js'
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
 * saving, error (ApiError of a refused save), onSave({ instructors, ...(offering.course.type === 'ELECTIVE' ? { electiveBlock } : {}) }), onClose()
 */
export default function OfferingEditDialog({ offering, accounts, loadingAccounts, saving, error, onSave, onClose }) {
  const [instructors, setInstructors] = useState(offering.instructors)
  const [electiveBlock, setElectiveBlock] = useState(offering.electiveBlock ?? '')
  const majors = useQuery({ queryKey: ['majors'], queryFn: getMajors, enabled: offering.course.type === 'ELECTIVE' })
  const blockCount = Math.max(Number(electiveBlock) || 0, ...(majors.data?.majors ?? []).filter((major) => offering.course.majorIds.includes(major.id)).flatMap((major) => (major.requiredElectivesBySemester ?? []).map((entry) => entry.count)))
  // The roster the last save sent: the server's refusal is about that one only.
  const [sent, setSent] = useState(null)
  const missing = instructors.length ? undefined : 'Add at least one instructor.'
  const refused = sent === instructors ? error : null

  const submit = (event) => {
    event.preventDefault()
    if (missing || (offering.course.type === 'ELECTIVE' && !electiveBlock)) return
    setSent(instructors)
    onSave({ instructors, ...(offering.course.type === 'ELECTIVE' ? { electiveBlock } : {}) })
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
      {refused && !refused.fieldErrors?.instructors ? (
        <Alert tone="danger" title="Couldn't save the offering.">
          {refused.message}
        </Alert>
      ) : null}
      <form id={FORM_ID} noValidate onSubmit={submit} className="flex flex-col gap-5">
        {offering.course.type === 'ELECTIVE' ? <Field label="Elective choice block" required error={majors.error?.message} help={!blockCount ? 'Configure elective requirements in the catalogue first.' : undefined}>{(props) => <Select {...props} placeholder="Choose a block" value={electiveBlock} disabled={saving || majors.isPending} options={Array.from({ length: blockCount }, (_, index) => ({ value: index + 1, label: `Block ${index + 1}` }))} onChange={(event) => setElectiveBlock(event.target.value)} />}</Field> : null}
        <InstructorsField value={instructors} onChange={setInstructors} accounts={accounts} loading={loadingAccounts} error={missing ?? refused?.fieldErrors?.instructors} />
      </form>
    </Modal>
  )
}

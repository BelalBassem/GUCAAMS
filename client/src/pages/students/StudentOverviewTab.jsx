import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'
import EmptyState from '../../components/EmptyState.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { assignAdvisor, getAdvisors } from '../../services/advisorService.js'
import { formatDateTime } from '../../utils/formatters.js'
import { ROLES, STUDENT_TYPES, STUDENT_TYPE_LABELS } from '../../utils/roles.js'

// Loay owns this action. Until his component is supplied, show a clear
// unavailable state rather than implementing account activation here.
const AccountStatusAction = lazy(() => import('../account/AccountStatusAction.jsx').then((module) => ({
  default: module.default ?? (() => <p className="text-small text-ink-muted">Account controls are not available yet.</p>),
})))

// Overview for requirements 9, 53 and 14. The student comes from the hub; a
// coordinator can assign or reassign an advising student's advisor, chosen
// from the advisors in the advising system (advisorService.js).
export default function StudentOverviewTab({ student }) {
  const { user } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [open, setOpen] = useState(false)
  const [advisorId, setAdvisorId] = useState('')
  const [touched, setTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const advising = student?.studentType === STUDENT_TYPES.ADVISING
  const canAssign = user?.role === ROLES.COORDINATOR && advising
  // Only coordinators may read the advisor list, and only they need it.
  const advisorsQuery = useQuery({ queryKey: ['advisors'], queryFn: getAdvisors, enabled: canAssign })
  const advisors = advisorsQuery.data ?? []
  const advisorsLoading = advisorsQuery.isPending
  const advisorsError = advisorsQuery.error
  const onRetryAdvisors = advisorsQuery.refetch
  const currentAdvisor = student?.assignedAdvisor
  const reassigning = Boolean(currentAdvisor)
  const eligibleAdvisors = advisors.filter((advisor) => advisor.isActive !== false && advisor.isMember !== false)
  const selected = eligibleAdvisors.find((advisor) => String(advisor.id) === advisorId)
  const unchanged = Boolean(advisorId && advisorId === String(currentAdvisor?.id))
  const validation = !advisorId ? 'Choose an advisor.' : !selected ? 'Choose an available advisor.' : unchanged ? 'Choose a different advisor to reassign this student.' : null
  const unavailable = advisorsLoading ? 'Wait for advisors to load' : advisorsError ? 'Reload the advisor list first' : !eligibleAdvisors.length ? 'No available advisors to choose from' : undefined

  if (!student) return <Card><EmptyState icon="user" title="Student information is unavailable" description="Choose a student from the list to view their overview." /></Card>

  const startAssignment = () => {
    setAdvisorId('')
    setTouched(false)
    setSaveError(null)
    setOpen(true)
  }
  const close = () => {
    if (!saving) setOpen(false)
  }
  const submit = async (event) => {
    event.preventDefault()
    setTouched(true)
    if (validation || unavailable || saving || !canAssign) return
    setSaving(true)
    setSaveError(null)
    try {
      await assignAdvisor({ studentId: student.id, advisorId: selected.id })
      // Wait for the hub's student, so the card shows the new advisor before the
      // dialog closes; the Students list shows the advisor too.
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['student', student.id] }), queryClient.invalidateQueries({ queryKey: ['students'] })])
      toast.success(reassigning ? 'Advisor reassigned' : 'Advisor assigned', { description: `${selected.fullName} is now assigned to ${student.fullName}.` })
      setOpen(false)
    } catch (error) {
      setSaveError(error?.message || 'The advisor could not be assigned. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card>
          <Card.Header title="Student information" />
          <Card.Body>
            <dl className="grid gap-5 sm:grid-cols-2">
              <Detail label="Full name">{student.fullName}</Detail>
              <Detail label="Student ID" mono>{student.studentId ?? 'Not available'}</Detail>
              <Detail label="GUC email"><span className="break-all">{student.email}</span></Detail>
              <Detail label="Student type">{STUDENT_TYPE_LABELS[student.studentType] ?? 'Not available'}</Detail>
              <Detail label="Major">{student.major ?? 'Not available'}</Detail>
              <Detail label="Current semester" mono>{student.currentSemester ?? 'Not available'}</Detail>
              <Detail label="Academic standing">{student.academicStanding ? <StatusBadge status={student.academicStanding} /> : 'Not available'}</Detail>
              <Detail label="Account status">{student.accountStatus ? <StatusBadge status={student.accountStatus} /> : 'Not available'}</Detail>
            </dl>
          </Card.Body>
          {user?.role === ROLES.ADMINISTRATOR ? <Card.Footer><Suspense fallback={<Skeleton className="h-8 w-40" />}><AccountStatusAction student={student} /></Suspense></Card.Footer> : null}
        </Card>
        <div className="flex flex-col gap-5">
          <Card>
            <Card.Header title="Scheduling workflow" />
            <Card.Body className="flex flex-col gap-4">
              <dl className="grid gap-5 sm:grid-cols-2">
                <Detail label="Workflow status">{student.workflowStatus ? <StatusBadge status={student.workflowStatus} /> : advising ? 'Not available' : 'No schedule yet'}</Detail>
                <Detail label="Blocking step">{student.blockingStep || 'None'}</Detail>
                <Detail label="Last update">{formatDateTime(student.updatedAt, 'Not available')}</Detail>
              </dl>
              <p className="text-small text-ink-muted">Workflow status is calculated from completed actions.</p>
            </Card.Body>
          </Card>
          <Card>
            <Card.Header title="Assigned advisor" actions={canAssign ? <Button size="sm" onClick={startAssignment}>{reassigning ? 'Reassign advisor' : 'Assign advisor'}</Button> : undefined} />
            <Card.Body>
              {advising ? currentAdvisor ? <dl className="grid gap-5 sm:grid-cols-2"><Detail label="Name">{currentAdvisor.fullName}</Detail><Detail label="GUC email"><span className="break-all">{currentAdvisor.email ?? 'Not available'}</span></Detail></dl> : <p className="text-small text-ink-muted">No advisor has been assigned to this student.</p> : <p className="text-small text-ink-muted">Advisor assignment applies to advising students.</p>}
            </Card.Body>
          </Card>
        </div>
      </div>
      <Modal
        open={open && canAssign} onClose={close} busy={saving}
        title={reassigning ? 'Reassign advisor' : 'Assign advisor'}
        description={`Choose an advisor for ${student.fullName}.`}
        footer={<><Button onClick={close} disabled={saving}>Cancel</Button><Button variant="primary" type="submit" form="assign-student-advisor" loading={saving} disabledReason={unavailable || (unchanged ? validation : undefined)}>{reassigning ? 'Reassign advisor' : 'Assign advisor'}</Button></>}
      >
        <dl><Detail label="Current advisor">{currentAdvisor?.fullName ?? 'Not assigned'}</Detail></dl>
        <Alert title="Existing records are preserved.">Assignment changes keep the student's schedule, requests, plans and advisor history.</Alert>
        {advisorsError ? <Alert tone="danger" title="Couldn't load advisors." action={onRetryAdvisors ? <Button size="sm" onClick={onRetryAdvisors}>Try again</Button> : undefined}>{advisorsError.message ?? 'Try loading the advisor list again.'}</Alert> : null}
        {saveError ? <Alert tone="danger" title="Assignment failed.">{saveError}</Alert> : null}
        {unavailable ? <p className="text-small text-ink-muted">{unavailable}.</p> : null}
        <form id="assign-student-advisor" onSubmit={submit} noValidate>
          <Field label="Advisor" required error={touched ? validation : null} help={selected?.email}>
            {(props) => <Select {...props} required placeholder="Choose an advisor" value={advisorId} disabled={saving || advisorsLoading || Boolean(advisorsError)} options={eligibleAdvisors.map((advisor) => ({ value: advisor.id, label: advisor.fullName }))} onBlur={() => setTouched(true)} onChange={(event) => { setAdvisorId(event.target.value); setSaveError(null) }} />}
          </Field>
        </form>
      </Modal>
    </>
  )
}

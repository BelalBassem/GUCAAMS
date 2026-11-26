import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'
import EmptyState from '../../components/EmptyState.jsx'
import JourneyLine from '../../components/JourneyLine.jsx'
import ErrorState from '../../components/ErrorState.jsx'
import StatusBadge from '../../components/StatusBadge.jsx'
import WorkflowBadges from '../../components/WorkflowBadges.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Detail from '../../components/ui/Detail.jsx'
import Field from '../../components/ui/Field.jsx'
import Modal from '../../components/ui/Modal.jsx'
import Select from '../../components/ui/Select.jsx'
import Skeleton from '../../components/ui/Skeleton.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { getAdvisingSummary } from '../../services/advisingSummaryService.js'
import { assignAdvisor, unassignAdvisor, getAdvisors } from '../../services/advisorService.js'
import { formatDateTime, formatGpa } from '../../utils/formatters.js'
import { ROLES, STUDENT_TYPES, STUDENT_TYPE_LABELS } from '../../utils/roles.js'
import { advisingReasonLabel } from '../../utils/statuses.js'
import { overviewAdvisingEvidence } from '../../utils/advisingEvidence.js'

// Loay owns this action. Until his component is supplied, show a clear
// unavailable state rather than implementing account activation here.
const AccountStatusAction = lazy(() => import('../account/AccountStatusAction.jsx').then((module) => ({
  default: module.default ?? (() => <p className="text-small text-ink-muted">Account controls are not available yet.</p>),
})))

function AdvisingSummaryDetails({ query, extra }) {
  const { data, error, isPending, refetch } = query
  if (isPending) return <div aria-busy="true" aria-label="Loading advising summary"><Skeleton className="h-20 w-full" /></div>
  if (error) return (
    <>
      <ErrorState compact title="Couldn't load advising summary" error={error} onRetry={refetch} />
      <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{extra}</dl>
    </>
  )

  if (!data) return <Alert tone="warning">Advising summary data is unavailable. Reload the student details.</Alert>
  const { allowance, bachelorEligibility } = data

  return (
    <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
      <Detail label="Credit-hour allowance">
        {allowance?.allowed == null ? 'Not available' : `${allowance.allowed} credit hours`}
        {allowance?.base != null ? <span className="block text-small text-ink-muted">
          Semester {allowance.semester} starts at {allowance.base} credit hours.
          {allowance.probation ? ' Probation reduces this by 25%, rounded up, and the allowance cannot be increased.' : ''}
        </span> : null}
      </Detail>
      <Detail label="Base allowance after probation adjustment">{allowance?.probationAllowance == null ? 'Unconfigured' : `${allowance.probationAllowance} credit hours`}</Detail>
      <Detail label="Activated extra hours">{allowance?.extra ?? 0} credit hours</Detail>
      <Detail label="Schedule status"><WorkflowBadges values={data.workflowStatuses} /></Detail>
      <Detail label="Blocking steps"><WorkflowBadges values={data.blockingSteps} empty="None" /></Detail>
      <Detail label="Bachelor-project eligibility" className="sm:col-span-2 lg:col-span-1">
        {bachelorEligibility == null ? 'Not available' : bachelorEligibility.eligible ? 'Eligible' : 'Ineligible'}
        {bachelorEligibility?.eligible === false && bachelorEligibility.missing?.length ? (
          <ul aria-label="Missing bachelor-project requirements" className="mt-1 list-disc space-y-1 pl-5 text-small text-ink-muted">
            {bachelorEligibility.missing.map((requirement) => <li key={requirement}>{requirement}</li>)}
          </ul>
        ) : null}
      </Detail>
      {extra}
    </dl>
  )
}

// One titled part of the Advising card, divided from the part above it by a rule.
// Why a course supports an advising reason, in two or three words.
const EVIDENCE_REASONS = {
  PREREQUISITE_BLOCKED: 'Prerequisite overdue',
  ADVANCED_COURSES: 'Taken ahead of plan',
  UNREGISTERED: 'Not registered',
}

// One course behind the advising reasons: its code, and on hover or focus the
// short reason and the term it comes from.
function EvidenceChip({ item }) {
  const details = [
    `${EVIDENCE_REASONS[item.source] ?? 'Not passed'}${item.prerequisiteCodes?.length ? ` (${item.prerequisiteCodes.join(', ')})` : ''}`,
    item.termName,
    item.originTerm ? `Origin: ${item.originTerm}` : null,
    item.grades?.length ? `Grades: ${item.grades.join(', ')}` : null,
  ].filter(Boolean)
  return (
    <li tabIndex={0} className="group relative inline-flex h-7 cursor-default items-center rounded-md bg-surface px-2.5 font-mono text-small font-medium text-ink-strong ring-1 ring-inset ring-line-strong hover:ring-line-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember-600">
      {item.courseCode ?? 'Registered course'}
      <span className="sr-only">: {details.join(', ')}</span>
      <span
        aria-hidden="true"
        className="pointer-events-none invisible absolute bottom-full left-0 z-20 mb-1.5 flex flex-col gap-0.5 whitespace-nowrap rounded-md bg-graphite-900 px-2.5 py-1.5 font-sans text-caption font-normal text-white group-hover:visible group-focus-visible:visible"
      >
        {details.map((line) => <span key={line}>{line}</span>)}
      </span>
    </li>
  )
}

function Section({ title, actions, children }) {
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-5 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-small font-semibold text-ink-strong">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  )
}

// Overview for requirements 9, 53 and 14. The student comes from the hub; a
// coordinator can assign, reassign, or remove an advising student's advisor, chosen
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
  const [removing, setRemoving] = useState(null)
  const [removingBusy, setRemovingBusy] = useState(false)
  const [removeError, setRemoveError] = useState(null)
  const advising = student?.studentType === STUDENT_TYPES.ADVISING
  const canViewSummary = advising && [ROLES.ADVISOR, ROLES.COORDINATOR, ROLES.ADMINISTRATOR].includes(user?.role)
  const summaryQuery = useQuery({
    queryKey: ['student', student?.id, 'advising-summary', user?.role],
    queryFn: () => getAdvisingSummary(student.id),
    enabled: canViewSummary && Boolean(student?.id),
    retry: false,
  })
  const advisingReasons = (canViewSummary && summaryQuery.data?.advisingReasons) || student?.advisingReasons
  const advisingEvidence = overviewAdvisingEvidence(student)
  // Why the student is advised, and the courses behind it, as the last facts of the advising summary.
  const reasonDetails = (
    <>
      <Detail label="Advising reasons" className="sm:col-span-2 lg:col-span-1">
        {advisingReasons?.length ? (
          <ul className="list-disc space-y-1 pl-5">
            {advisingReasons.map((reason) => <li key={reason}>{advisingReasonLabel(reason)}{reason === 'PROBATION' && student.gpa != null ? ` - GPA ${formatGpa(student.gpa)} is at or above 3.7` : reason === 'SPRING_INTAKE' ? ` - student ID ${student.studentId}` : ''}</li>)}
          </ul>
        ) : 'No current reason. The previous advising classification is retained.'}
      </Detail>
      {advisingEvidence.length ? (
        <Detail label="Courses behind the reasons" className="sm:col-span-2 lg:col-span-1">
          <ul aria-label="Courses supporting current advising reasons" className="mt-1 flex flex-wrap gap-2">
            {advisingEvidence.map((item, index) => <EvidenceChip key={`${item.courseId}-${item.source}-${index}`} item={item} />)}
          </ul>
        </Detail>
      ) : null}
    </>
  )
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
    if (!canAssign || saving || removingBusy) return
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
    if (validation || unavailable || saving || removingBusy || !canAssign) return
    setSaving(true)
    setSaveError(null)
    try {
      await assignAdvisor({ studentId: student.id, advisorId: selected.id })
      // Wait for the hub's student, so the card shows the new advisor before the
      // dialog closes; the Students list shows the advisor too.
      await refreshAssignments()
      toast.success(reassigning ? 'Advisor reassigned' : 'Advisor assigned', { description: `${selected.fullName} (${selected.email}) is now assigned to ${student.fullName}.` })
      setOpen(false)
    } catch (error) {
      setSaveError(error?.message || 'The advisor could not be assigned. Try again.')
    } finally {
      setSaving(false)
    }
  }
  const refreshAssignments = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['student', student.id] }),
    queryClient.invalidateQueries({ queryKey: ['students'] }),
    queryClient.invalidateQueries({ queryKey: ['advising-students'] }),
    queryClient.invalidateQueries({ queryKey: ['advisors'] }),
  ])
  const startRemoval = () => {
    if (!canAssign || !currentAdvisor || saving || removingBusy) return
    setRemoveError(null)
    setRemoving({ studentId: student.id, studentName: student.fullName, advisor: { ...currentAdvisor } })
  }
  const removeAssignment = async () => {
    if (!canAssign || !removing || removing.studentId !== student.id || removingBusy || saving) return
    setRemovingBusy(true)
    setRemoveError(null)
    try {
      await unassignAdvisor({ studentId: removing.studentId, advisorId: removing.advisor.id })
      await refreshAssignments()
      toast.success('Assigned advisor removed', { description: `${removing.studentName} now has no assigned advisor.` })
      setRemoving(null)
    } catch (error) {
      setRemoveError(error?.message || 'The advisor assignment could not be removed. Try again.')
      if (error?.status === 409) await refreshAssignments()
    } finally {
      setRemovingBusy(false)
    }
  }

  return (
    <>
      <div className="grid gap-5">
        <Card>
          <Card.Header title="Student information" />
          <Card.Body>
            <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              <Detail label="Full name">{student.fullName}</Detail>
              <Detail label="Student ID" mono>{student.studentId ?? 'Not available'}</Detail>
              <Detail label="GUC email"><span className="break-all">{student.email}</span></Detail>
              <Detail label="Student type">{STUDENT_TYPE_LABELS[student.studentType] ?? 'Not available'}</Detail>
              <Detail label="Major">{student.major ?? 'Not available'}</Detail>
              <Detail label="Current semester" mono>{student.currentSemester ?? 'Not available'}</Detail>
              <Detail label="Academic standing">{student.academicStanding ? <StatusBadge status={student.academicStanding} /> : 'Not available'}</Detail>
              <Detail label="GPA (German scale)" mono>{student.gpa == null ? 'No graded courses yet' : formatGpa(student.gpa)}</Detail>
              <Detail label="Account status">{student.accountStatus ? <StatusBadge status={student.accountStatus} /> : 'Not available'}</Detail>
            </dl>
          </Card.Body>
          {user?.role === ROLES.ADMINISTRATOR ? <Card.Footer><Suspense fallback={<Skeleton className="h-8 w-40" />}><AccountStatusAction student={student} /></Suspense></Card.Footer> : null}
        </Card>
        <Card>
          <Card.Header title={advising ? 'Advising' : 'Scheduling'} />
          <Card.Body className="flex flex-col gap-5">
            {advising ? <Section title="Advising summary">
              {canViewSummary && student.id ? <AdvisingSummaryDetails query={summaryQuery} extra={reasonDetails} /> : <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{reasonDetails}</dl>}
              {advisingReasons?.includes('PROBATION') ? <p className="text-small text-ink-muted">Probation is based on GPA from completed, graded courses. Current registrations without final grades do not count toward GPA.</p> : null}
              {student.standingConfigurationIssues?.length ? <Alert tone="warning" title="Standing needs calendar or curriculum configuration">{student.standingConfigurationIssues.join('; ')}</Alert> : null}
            </Section> : null}
            <Section title="Scheduling workflow">
              {advising ? <JourneyLine statuses={student.workflowStatuses} blocking={student.blockingSteps} viewer="staff" /> : null}
              <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                <Detail label="Workflow status"><WorkflowBadges values={student.workflowStatuses} /></Detail>
                <Detail label="Blocking step"><WorkflowBadges values={student.blockingSteps} empty="None" /></Detail>
                <Detail label="Last update">{formatDateTime(student.updatedAt, 'Not available')}</Detail>
              </dl>
              <p className="text-small text-ink-muted">Workflow status is calculated from completed actions.</p>
            </Section>
            <Section title="Assigned advisor" actions={canAssign ? <div className="flex flex-wrap items-center justify-end gap-2">
              <Button size="sm" onClick={startAssignment} disabled={saving || removingBusy}>{reassigning ? 'Reassign advisor' : 'Assign advisor'}</Button>
              {currentAdvisor ? <Button size="sm" variant="danger-quiet" onClick={startRemoval} disabled={saving || removingBusy}>Remove assigned advisor</Button> : null}
            </div> : undefined}>
              {advising ? currentAdvisor ? <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4"><Detail label="Name">{currentAdvisor.fullName}</Detail><Detail label="GUC email"><span className="break-all">{currentAdvisor.email ?? 'Not available'}</span></Detail></dl> : <p className="text-small text-ink-muted">No advisor has been assigned to this student.</p> : <p className="text-small text-ink-muted">Advisor assignment applies to advising students.</p>}
            </Section>
          </Card.Body>
        </Card>
      </div>
      <ConfirmDialog
        open={Boolean(canAssign && removing?.studentId === student.id)}
        onCancel={() => { if (!removingBusy) setRemoving(null) }}
        onConfirm={removeAssignment}
        loading={removingBusy}
        title="Remove assigned advisor?"
        description={`Remove ${removing?.advisor.fullName ?? 'the advisor'} (${removing?.advisor.email ?? ''}) from ${removing?.studentName ?? student.fullName}? The student will have no assigned advisor afterward.`}
        confirmLabel="Remove assigned advisor"
        error={removeError}
        confirmDisabledReason={removing && removing.advisor.id !== currentAdvisor?.id ? 'The assignment has changed. Close this confirmation and review the current advisor.' : undefined}
      />
      <Modal
        open={open && canAssign} onClose={close} busy={saving}
        title={reassigning ? 'Reassign advisor' : 'Assign advisor'}
        description={`Choose an advisor for ${student.fullName}.`}
        footer={<><Button onClick={close} disabled={saving}>Cancel</Button><Button variant="primary" type="submit" form="assign-student-advisor" loading={saving} disabledReason={unavailable || (unchanged ? validation : undefined)}>{reassigning ? 'Reassign advisor' : 'Assign advisor'}</Button></>}
      >
        <dl><Detail label="Current advisor">{currentAdvisor ? `${currentAdvisor.fullName} (${currentAdvisor.email})` : 'Not assigned'}</Detail></dl>
        <Alert title="Existing records are preserved.">Assignment changes keep the student's schedule, requests, plans and advisor history.</Alert>
        {advisorsError ? <Alert tone="danger" title="Couldn't load advisors." action={onRetryAdvisors ? <Button size="sm" onClick={onRetryAdvisors}>Try again</Button> : undefined}>{advisorsError.message ?? 'Try loading the advisor list again.'}</Alert> : null}
        {saveError ? <Alert tone="danger" title="Assignment failed.">{saveError}</Alert> : null}
        {unavailable ? <p className="text-small text-ink-muted">{unavailable}.</p> : null}
        <form id="assign-student-advisor" onSubmit={submit} noValidate>
          <Field label="Advisor name and GUC email" required error={touched ? validation : null} help={selected ? `Confirm ${selected.fullName} (${selected.email}) before saving.` : 'Choose an advisor by name and email.'}>
            {(props) => <Select {...props} required placeholder="Choose an advisor" value={advisorId} disabled={saving || advisorsLoading || Boolean(advisorsError)} options={eligibleAdvisors.map((advisor) => ({ value: advisor.id, label: `${advisor.fullName} — ${advisor.email}` }))} onBlur={() => setTouched(true)} onChange={(event) => { setAdvisorId(event.target.value); setSaveError(null) }} />}
          </Field>
        </form>
      </Modal>
    </>
  )
}

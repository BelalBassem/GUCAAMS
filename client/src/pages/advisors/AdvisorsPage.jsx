import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import DataTable from '../../components/DataTable.jsx'
import EmptyState from '../../components/EmptyState.jsx'
import PageHeader from '../../components/PageHeader.jsx'
import Alert from '../../components/ui/Alert.jsx'
import Avatar from '../../components/ui/Avatar.jsx'
import Button from '../../components/ui/Button.jsx'
import Card from '../../components/ui/Card.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import Field from '../../components/ui/Field.jsx'
import Input from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { useAuth } from '../../hooks/useAuth.js'
import { useToast } from '../../hooks/useToast.js'
import { addAdvisor, getAdvisors, lookupAdvisor, removeAdvisor } from '../../services/advisorService.js'
import { plural } from '../../utils/formatters.js'
import { isStaffEmail, ROLES } from '../../utils/roles.js'

// Advisors in the advising system (reqs 11, 12): list, add by GUC email after
// confirming the full name, and remove. Coordinators only. An advisor row:
// see advisorService.js.
export default function AdvisorsPage() {
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['advisors'], queryFn: getAdvisors })
  const advisors = query.data ?? null
  const loading = query.isPending
  const error = query.error
  const onRetry = query.refetch
  const { user } = useAuth()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [touched, setTouched] = useState(false)
  const [candidate, setCandidate] = useState(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [removing, setRemoving] = useState(null)
  const [removeEmailOpen, setRemoveEmailOpen] = useState(false)
  const [removeEmail, setRemoveEmail] = useState('')
  const [removeEmailTouched, setRemoveEmailTouched] = useState(false)
  const normalizedEmail = email.trim().toLowerCase()
  const rows = Array.isArray(advisors) ? advisors : []
  const duplicate = rows.some((advisor) => advisor.email?.toLowerCase() === normalizedEmail)
  const emailError = !normalizedEmail ? 'Enter the staff member’s GUC email.' : !isStaffEmail(normalizedEmail) ? 'Use a staff email ending in @guc.edu.eg.' : duplicate ? 'This advisor is already listed.' : null
  const ready = Array.isArray(advisors) && !loading && !error
  const unavailable = !ready ? 'The advisor list must be loaded before adding an advisor.' : null
  const normalizedRemoveEmail = removeEmail.trim().toLowerCase()
  const removeCandidate = rows.find((advisor) => advisor.email?.toLowerCase() === normalizedRemoveEmail && advisor.isMember)
  const removeEmailError = !normalizedRemoveEmail ? 'Enter the advisor’s GUC email.' : !isStaffEmail(normalizedRemoveEmail) ? 'Use a staff email ending in @guc.edu.eg.' : !removeCandidate ? 'This email is not in the advisor list.' : null

  const startAdd = () => {
    setEmail(''); setTouched(false); setCandidate(null); setActionError(null); setOpen(true)
  }
  const closeAdd = () => { if (!busy) setOpen(false) }
  const startRemoveEmail = () => {
    setRemoveEmail(''); setRemoveEmailTouched(false); setActionError(null); setRemoveEmailOpen(true)
  }
  const findForRemoval = (event) => {
    event.preventDefault()
    setRemoveEmailTouched(true)
    if (busy || !ready || removeEmailError || user?.role !== ROLES.COORDINATOR) return
    setRemoveEmailOpen(false)
    setRemoving(removeCandidate)
  }
  const submit = async (event) => {
    event.preventDefault()
    setTouched(true)
    if (busy || emailError || unavailable || user?.role !== ROLES.COORDINATOR) return
    setBusy(true); setActionError(null)
    try {
      if (!candidate) {
        const found = await lookupAdvisor(normalizedEmail)
        if (!found?.id || !found.fullName || found.email?.trim().toLowerCase() !== normalizedEmail) {
          throw new Error('No matching staff member was found. Check the email and try again.')
        }
        if (rows.some((advisor) => advisor.id === found.id)) throw new Error('This advisor is already listed.')
        if (found.isActive === false) throw new Error(`${found.fullName}'s account is deactivated. An administrator must activate it before they can be added.`)
        setCandidate(found)
      } else {
        const { emailSent } = await addAdvisor(normalizedEmail)
        await queryClient.invalidateQueries({ queryKey: ['advisors'] })
        toast.success(`${candidate.fullName} added as an advisor`, { description: emailSent ? 'They have been notified by email.' : 'The notification email could not be sent. Let them know yourself.' })
        setOpen(false)
      }
    } catch (failure) {
      setActionError(failure?.message || 'Could not add the advisor. Try again.')
    } finally { setBusy(false) }
  }
  const remove = async () => {
    if (busy || !removing || user?.role !== ROLES.COORDINATOR) return
    setBusy(true); setActionError(null)
    try {
      const { unassignedStudents } = await removeAdvisor(removing.email)
      // Their students lose their advisor, so the student lists change too.
      await Promise.all(['advisors', 'students', 'student', 'advising-students', 'users'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })))
      toast.success(`${removing.fullName} removed from the advisor list`, { description: unassignedStudents.length ? `${plural(unassignedStudents.length, 'student')} now ${unassignedStudents.length === 1 ? 'has' : 'have'} no advisor. Assign a new one from the Students page.` : undefined })
      setRemoving(null)
    } catch (failure) {
      setActionError(failure?.message || 'Could not remove the advisor. Try again.')
    } finally { setBusy(false) }
  }

  if (user?.role !== ROLES.COORDINATOR) return <Card><EmptyState icon="lock" title="Advisors are managed by Coordinators" description="Return to your available pages using the sidebar." /></Card>

  const columns = [
    { key: 'fullName', header: 'Advisor', render: (advisor) => <div className="flex items-center gap-3"><Avatar name={advisor.fullName} /><span className="font-medium text-ink-strong">{advisor.fullName}</span></div> },
    { key: 'email', header: 'GUC email' },
    { key: 'actions', header: 'Actions', align: 'right', render: (advisor) => <Button size="sm" variant="danger-quiet" onClick={() => { setActionError(null); setRemoving(advisor) }} aria-label={`Remove ${advisor.fullName}`}>Remove</Button> },
  ]

  return (
    <>
      <PageHeader title="Advisors" breadcrumbs={[{ label: 'Setup' }, { label: 'Advisors' }]} back={{ label: 'Back to Students', to: '/students' }} meta={ready ? [plural(rows.length, 'advisor')] : []} actions={<><Button variant="danger-quiet" onClick={startRemoveEmail} disabledReason={!ready ? 'Load the advisor list first' : undefined}>Remove advisor by email</Button><Button variant="primary" icon="plus" onClick={startAdd}>Add advisor</Button></>} />
      <DataTable columns={columns} rows={rows} loading={loading} error={error} onRetry={onRetry} errorTitle="Couldn't load advisors" caption="Advisors" empty={!ready ? { title: 'Advisor data is not available yet', description: 'Advisors will appear here once records are connected.' } : { title: 'No advisors added', description: 'Add a staff member as an advisor using their GUC email.', action: <Button onClick={startAdd}>Add advisor</Button> }} />
      <Modal open={open} onClose={closeAdd} busy={busy} title="Add advisor" description="Find the staff member by GUC email, then confirm their full name." footer={<><Button variant="ghost" onClick={closeAdd} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" form="add-advisor" loading={busy} disabledReason={unavailable}>{candidate ? 'Confirm add advisor' : 'Find staff member'}</Button></>}>
        {unavailable ? <Alert title="Not available yet.">{unavailable}</Alert> : null}
        <form id="add-advisor" onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Field label="GUC email" required error={touched ? emailError : null} help="Use their staff email, such as name@guc.edu.eg.">
            {(props) => <Input {...props} type="email" autoComplete="email" value={email} disabled={busy} onBlur={() => setTouched(true)} onChange={(event) => { setEmail(event.target.value); setCandidate(null); setActionError(null) }} />}
          </Field>
          {candidate ? <Card><Card.Body><div className="flex items-center gap-3"><Avatar name={candidate.fullName} /><div><p className="font-medium text-ink-strong">{candidate.fullName}</p><p className="text-small text-ink-muted">{candidate.email}</p></div></div><p className="mt-3 text-small text-ink-muted">Confirm that this is the staff member you want to add as an advisor.</p></Card.Body></Card> : null}
          {actionError ? <Alert tone="danger">{actionError}</Alert> : null}
        </form>
      </Modal>
      <Modal open={removeEmailOpen} onClose={() => { if (!busy) setRemoveEmailOpen(false) }} busy={busy} title="Remove advisor by email" description="Enter the advisor’s GUC email, then confirm their name before removal." footer={<><Button variant="ghost" onClick={() => setRemoveEmailOpen(false)} disabled={busy}>Cancel</Button><Button type="submit" form="find-advisor-to-remove" disabledReason={!ready ? 'Load the advisor list first' : undefined}>Find advisor</Button></>}>
        <form id="find-advisor-to-remove" onSubmit={findForRemoval} noValidate>
          <Field label="Advisor GUC email" required error={removeEmailTouched ? removeEmailError : null}>
            {(props) => <Input {...props} type="email" autoComplete="email" value={removeEmail} onBlur={() => setRemoveEmailTouched(true)} onChange={(event) => setRemoveEmail(event.target.value)} />}
          </Field>
        </form>
      </Modal>
      <ConfirmDialog open={Boolean(removing)} onCancel={() => { if (!busy) setRemoving(null) }} onConfirm={remove} loading={busy} title={`Remove ${removing?.fullName ?? 'advisor'}?`} description={`${removing?.email ?? 'This advisor'} will no longer advise students, and their current students will have no advisor until you assign a new one. Their past actions stay in the history.`} confirmLabel="Remove advisor" error={actionError} />
    </>
  )
}

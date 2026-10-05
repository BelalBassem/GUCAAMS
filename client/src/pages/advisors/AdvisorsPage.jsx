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
import { isStaffEmail, ROLES } from '../../utils/roles.js'

// Provisional presentation interface; shared service integration comes later.
// advisors: null (not connected), or [{ id, fullName, email }].
// onLookupAdvisor({ email }) returns a verified { id, fullName, email }.
// onAddAdvisor({ advisorId, email }) and onRemoveAdvisor({ advisorId }) must
// refresh the supplied list before resolving and reject on server refusal.
export default function AdvisorsPage({ advisors = null, loading = false, error = null, onRetry, onLookupAdvisor, onAddAdvisor, onRemoveAdvisor }) {
  const { user } = useAuth()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [touched, setTouched] = useState(false)
  const [candidate, setCandidate] = useState(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState(null)
  const [removing, setRemoving] = useState(null)
  const normalizedEmail = email.trim().toLowerCase()
  const rows = Array.isArray(advisors) ? advisors : []
  const duplicate = rows.some((advisor) => advisor.email?.toLowerCase() === normalizedEmail)
  const emailError = !normalizedEmail ? 'Enter the advisor’s GUC email.' : !isStaffEmail(normalizedEmail) ? 'Use a staff email ending in @guc.edu.eg.' : duplicate ? 'This advisor is already listed.' : null
  const ready = Array.isArray(advisors) && !loading && !error
  const unavailable = !ready ? 'The advisor list must be loaded before adding an advisor.' : !onLookupAdvisor || !onAddAdvisor ? 'Adding advisors will be available once the service is connected.' : null

  const startAdd = () => {
    setEmail(''); setTouched(false); setCandidate(null); setActionError(null); setOpen(true)
  }
  const closeAdd = () => { if (!busy) setOpen(false) }
  const submit = async (event) => {
    event.preventDefault()
    setTouched(true)
    if (busy || emailError || unavailable || user?.role !== ROLES.COORDINATOR) return
    setBusy(true); setActionError(null)
    try {
      if (!candidate) {
        const found = await onLookupAdvisor({ email: normalizedEmail })
        if (!found?.id || !found.fullName || found.email?.trim().toLowerCase() !== normalizedEmail) {
          throw new Error('No matching advisor was found. Check the email and try again.')
        }
        if (rows.some((advisor) => advisor.id === found.id)) throw new Error('This advisor is already listed.')
        setCandidate(found)
      } else {
        await onAddAdvisor({ advisorId: candidate.id, email: normalizedEmail })
        toast.success(`${candidate.fullName} added as an advisor`)
        setOpen(false)
      }
    } catch (failure) {
      setActionError(failure?.message || 'Could not add the advisor. Try again.')
    } finally { setBusy(false) }
  }
  const remove = async () => {
    if (busy || !removing || !onRemoveAdvisor || user?.role !== ROLES.COORDINATOR) return
    setBusy(true); setActionError(null)
    try {
      await onRemoveAdvisor({ advisorId: removing.id })
      toast.success(`${removing.fullName} removed from the advisor list`)
      setRemoving(null)
    } catch (failure) {
      setActionError(failure?.message || 'Could not remove the advisor. Try again.')
    } finally { setBusy(false) }
  }

  if (user?.role !== ROLES.COORDINATOR) return <Card><EmptyState icon="lock" title="Advisors are managed by Coordinators" description="Return to your available pages using the sidebar." /></Card>

  const columns = [
    { key: 'fullName', header: 'Advisor', render: (advisor) => <div className="flex items-center gap-3"><Avatar name={advisor.fullName} /><span className="font-medium text-ink-strong">{advisor.fullName}</span></div> },
    { key: 'email', header: 'GUC email' },
    { key: 'actions', header: 'Actions', align: 'right', render: (advisor) => <Button size="sm" variant="danger-quiet" disabledReason={!onRemoveAdvisor ? 'Removal will be available once the service is connected.' : null} onClick={() => { setActionError(null); setRemoving(advisor) }} aria-label={`Remove ${advisor.fullName}`}>Remove</Button> },
  ]

  return (
    <>
      <PageHeader title="Advisors" breadcrumbs={[{ label: 'Setup' }, { label: 'Advisors' }]} back={{ label: 'Back to Students', to: '/students' }} meta={ready ? [`${rows.length} ${rows.length === 1 ? 'advisor' : 'advisors'}`] : []} actions={<Button variant="primary" icon="plus" onClick={startAdd}>Add advisor</Button>} />
      <DataTable columns={columns} rows={rows} loading={loading} error={error} onRetry={onRetry} errorTitle="Couldn't load advisors" caption="Advisors" empty={!ready ? { title: 'Advisor data is not available yet', description: 'Advisors will appear here once records are connected.' } : { title: 'No advisors added', description: 'Add an advisor using their GUC email.', action: <Button onClick={startAdd}>Add advisor</Button> }} />
      <Modal open={open} onClose={closeAdd} busy={busy} title="Add advisor" description="Find the advisor by GUC email, then confirm their full name." footer={<><Button variant="ghost" onClick={closeAdd} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" form="add-advisor" loading={busy} disabledReason={unavailable}>{candidate ? 'Confirm add advisor' : 'Find advisor'}</Button></>}>
        {unavailable ? <Alert title="Not available yet.">{unavailable}</Alert> : null}
        <form id="add-advisor" onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Field label="GUC email" required error={touched ? emailError : null} help="Use the advisor’s staff email, such as name@guc.edu.eg.">
            {(props) => <Input {...props} type="email" autoComplete="email" value={email} disabled={busy} onBlur={() => setTouched(true)} onChange={(event) => { setEmail(event.target.value); setCandidate(null); setActionError(null) }} />}
          </Field>
          {candidate ? <Card><Card.Body><div className="flex items-center gap-3"><Avatar name={candidate.fullName} /><div><p className="font-medium text-ink-strong">{candidate.fullName}</p><p className="text-small text-ink-muted">{candidate.email}</p></div></div><p className="mt-3 text-small text-ink-muted">Confirm that this is the advisor you want to add.</p></Card.Body></Card> : null}
          {actionError ? <Alert tone="danger">{actionError}</Alert> : null}
        </form>
      </Modal>
      <ConfirmDialog open={Boolean(removing)} onCancel={() => { if (!busy) setRemoving(null) }} onConfirm={remove} loading={busy} title={`Remove ${removing?.fullName ?? 'advisor'}?`} description="Remove this person from the advisor list. The server will check whether removal is allowed." confirmLabel="Remove advisor" error={actionError} confirmDisabledReason={!onRemoveAdvisor ? 'Removal will be available once the service is connected.' : null} />
    </>
  )
}
